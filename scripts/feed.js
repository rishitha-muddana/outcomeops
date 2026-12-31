// Publish a set of synthetic operations to Kafka for an isolated local trial.
import { Kafka } from 'kafkajs'
import { sample } from '../docs/lib/sample.js'
import { group } from '../docs/lib/engine.js'
const { date, runs, signals, ledger } = sample('queue')
const receipts = group(ledger, (x) => x.id),
  logs = group(signals, (x) => x.id)
const events = runs.map((run) => ({
  revision: 1,
  date,
  run,
  ledger: receipts.get(run.id) ?? [],
  signals: logs.get(run.id) ?? [],
}))
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(events))
} else {
  const kafka = new Kafka({
    clientId: 'outcomeops-demo',
    brokers: ['127.0.0.1:9092'],
  })
  const admin = kafka.admin(),
    publisher = kafka.producer()
  const topic = 'outcomeops-demo'
  try {
    await admin.connect()
    await admin.createTopics({ topics: [{ topic }] })
    await publisher.connect()
    for (let i = 0; i < events.length; i += 100) {
      await publisher.send({
        topic,
        messages: events
          .slice(i, i + 100)
          .map((e) => ({ key: e.run.id, value: JSON.stringify(e) })),
      })
      console.log('Published', i + 100, 'synthetic operations')
      await new Promise((r) => setTimeout(r, 500))
    }
  } finally {
    await Promise.allSettled([admin.disconnect(), publisher.disconnect()])
  }
}
