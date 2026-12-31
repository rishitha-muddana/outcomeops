import { Kafka, logLevel } from 'kafkajs'
import pg from 'pg'
import { readFileSync } from 'node:fs'

export async function startKafka(store, env, status) {
  const {
    KAFKA_BROKERS,
    KAFKA_TOPIC,
    KAFKA_GROUP = 'outcomeops-v2',
    KAFKA_USER,
    KAFKA_PASSWORD,
    KAFKA_CA,
  } = env
  if (!KAFKA_TOPIC || !KAFKA_BROKERS) throw Error('Missing Kafka connection')
  const secure = env.KAFKA_TLS === 'true' || !!KAFKA_CA
  if (
    (KAFKA_USER || KAFKA_PASSWORD) &&
    (!secure || !KAFKA_USER || !KAFKA_PASSWORD)
  )
    throw Error('Use TLS and both credentials')
  const kafka = new Kafka({
    brokers: KAFKA_BROKERS.split(','),
    clientId: 'outcomeops',
    logLevel: logLevel.NOTHING,
    ssl: KAFKA_CA ? { ca: [readFileSync(KAFKA_CA, 'utf8')] } : secure,
    sasl: KAFKA_USER
      ? { mechanism: 'plain', username: KAFKA_USER, password: KAFKA_PASSWORD }
      : undefined,
  })
  const consumer = kafka.consumer({
    groupId: KAFKA_GROUP,
    allowAutoTopicCreation: false,
  })
  const admin = kafka.admin()
  consumer.on(consumer.events.CRASH, () => {
    status.kafka = 'Disconnected'
  })
  consumer.on(consumer.events.GROUP_JOIN, () => {
    status.kafka = 'Consuming'
  })
  const stop = () =>
    Promise.allSettled([consumer.disconnect(), admin.disconnect()])
  try {
    await consumer.connect()
    await admin.connect()
    await consumer.subscribe({ topic: KAFKA_TOPIC, fromBeginning: true })
    await consumer.run({
      eachMessage: async ({ partition, message }) => {
        // Throw on failure so the group cannot silently acknowledge a bad event.
        try {
          const event = JSON.parse(message.value.toString('utf8'))
          store.ingest([event])
          status.kafka = 'Consuming'
          status.received = new Date().toISOString()
        } catch (error) {
          store.log('ingest blocked', { partition, offset: message.offset })
          status.kafka = 'Invalid event'
          throw error
        }
      },
    })
    return {
      stop,
      lag: async () => {
        const high = await admin.fetchTopicOffsets(KAFKA_TOPIC)
        const offsets = (
          await admin.fetchOffsets({
            groupId: KAFKA_GROUP,
            topics: [KAFKA_TOPIC],
          })
        )[0]?.partitions
        if (!offsets?.length) return null
        let lag = 0n
        for (const part of high) {
          const checkpoint = offsets.find((o) => o.partition === part.partition)
          if (!checkpoint || checkpoint.offset === '-1') return null
          const diff = BigInt(part.high) - BigInt(checkpoint.offset)
          if (diff > 0) lag += diff
        }
        return Number(lag)
      },
    }
  } catch (e) {
    await stop()
    throw e
  }
}

// The database owner defines this narrow view. No arbitrary SQL or mutation route.
export async function syncPostgres(store, env) {
  const client = new pg.Client({
    connectionString: env.LEDGER_DATABASE_URL,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  })
  try {
    await client.connect()
    await client.query('BEGIN READ ONLY')
    const { rows } = await client.query(
      'SELECT event FROM outcomeops_events LIMIT 10001',
    )
    if (rows.length > 10000)
      throw Error('Scope the view to 10,000 current events')
    await client.query('COMMIT')
    return rows.length ? store.ingest(rows.map((r) => r.event)) : { changed: 0 }
  } finally {
    await client.end()
  }
}
