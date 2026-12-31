// Targets only disposable loopback services from deploy/compose.yml.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { Kafka, Partitioners } from 'kafkajs'
import pg from 'pg'
import { store } from '../runtime/store.js'
import { syncPostgres, startKafka } from '../runtime/ingest.js'
import { sample } from '../docs/lib/sample.js'
import { setTimeout as wait } from 'node:timers/promises'

const db = store(':memory:')
const { runs, ledger } = sample()
const event = {
  date: new Date().toISOString().slice(0, 10),
  revision: 1,
  run: { ...runs[0], minute: 0 },
  ledger: [],
  signals: [],
}
const topic = 'outcomeops-check-' + randomUUID()
const brokers = ['127.0.0.1:9092']
const k = new Kafka({ brokers })
const admin = k.admin(),
  producer = k.producer({ createPartitioner: Partitioners.DefaultPartitioner })
const status = {}
let feed
const uri = 'postgresql://ops:sandbox-only@127.0.0.1:5463/postgres'
const client = new pg.Client({ connectionString: uri })
const schema = 'trial_' + randomUUID().replaceAll('-', '')
let created = false
try {
  await admin.connect()
  await admin.createTopics({ topics: [{ topic }] })
  await producer.connect()
  feed = await startKafka(
    db,
    { KAFKA_BROKERS: brokers[0], KAFKA_TOPIC: topic, KAFKA_GROUP: topic },
    status,
  )
  await producer.send({
    topic,
    messages: [event, event].map((e) => ({ value: JSON.stringify(e) })),
  })
  for (let i = 0; i < 60; i++) {
    if (db.dates().length && (await feed.lag()) === 0) break
    await wait(500)
  }
  assert.equal(db.dates()[0]?.n, 1)
  assert.equal(await feed.lag(), 0)
  assert.equal(db.monitor().metrics.verified, 0)
  console.log(
    'Duplicate Kafka events produced one operation with zero collector lag.',
  )
  await client.connect()
  await client.query('CREATE SCHEMA ' + schema)
  created = true
  await client.query('SET search_path TO ' + schema)
  await client.query(
    readFileSync(new URL('../deploy/ledger.sql', import.meta.url), 'utf8'),
  )
  const revised = {
    ...event,
    revision: 2,
    ledger: [{ ...ledger[0], minute: 0 }],
  }
  await client.query('INSERT INTO outcomeops_feed(event) VALUES ($1)', [
    revised,
  ])
  const input = {
    LEDGER_DATABASE_URL: uri + '?options=-csearch_path%3D' + schema,
  }
  assert.equal((await syncPostgres(db, input)).changed, 1)
  assert.equal((await syncPostgres(db, input)).changed, 0)
  assert.equal(db.monitor().metrics.verified, 1)
  assert.equal(db.ingest([event]).changed, 0)
  console.log(
    'PostgreSQL supplied final settlement. Stale and duplicate deliveries were ignored.',
  )
} finally {
  if (created) await client.query('DROP SCHEMA ' + schema + ' CASCADE')
  await client.end()
  await feed?.stop()
  await admin.disconnect()
  await producer.disconnect()
  db.close()
}
