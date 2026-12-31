import { readFileSync } from 'node:fs'
import { sample } from '../docs/lib/sample.js'
import { report } from '../docs/lib/engine.js'
const [source, config] = process.argv.slice(2)
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
try {
  const result =
    source === '--sample'
      ? sample(config)
      : report(source ? read(source) : sample(), config ? read(config) : {})
  console.log(JSON.stringify(result, null, 2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
