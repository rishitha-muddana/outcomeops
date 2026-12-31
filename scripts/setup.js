// Ask for a model and key, store them in .env, then make one small test call.
// The key is typed with echo off. It is never printed, logged or passed as an argument.
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mergeEnv } from '../lab/env.js'
import { chat } from '../lab/loop.js'
import { endpoint } from '../runtime/agent.js'

const providers = [
  ['Ollama on this computer (free, no key)', 'http://127.0.0.1:11434/v1'],
  ['OpenAI', 'https://api.openai.com/v1'],
  ['Anthropic', 'https://api.anthropic.com/v1'],
  ['OpenRouter', 'https://openrouter.ai/api/v1'],
  ['Another OpenAI-compatible address', ''],
]
if (!process.stdin.isTTY) {
  console.error(
    'Run npm run setup in your own terminal, or edit .env by hand using .env.example.',
  )
  process.exit(1)
}
let hidden = false
const output = new Writable({
  write(chunk, _, done) {
    if (!hidden) process.stdout.write(chunk)
    done()
  },
})
const ask = createInterface({ input: process.stdin, output, terminal: true })
try {
  console.log('Which model service do you want to use?\n')
  providers.forEach(([name], i) => console.log('  ' + (i + 1) + '. ' + name))
  const choice = Number(await ask.question('\nNumber: ')) - 1
  if (!providers[choice]) throw Error('Choose a number from the list.')
  const url = endpoint(
    providers[choice][1] ||
      (await ask.question('Address ending in /v1: ')).trim(),
  )
  const model = (
    await ask.question('Model name, exactly as your provider lists it: ')
  ).trim()
  if (!model) throw Error('A model name is required.')
  let token = ''
  if (choice !== 0) {
    process.stdout.write('API key (nothing will appear as you type or paste): ')
    hidden = true
    token = (await ask.question('')).trim()
    hidden = false
    process.stdout.write('\n')
    if (!token && choice < 4)
      throw Error('A key is required for this provider.')
  }
  const values = {
    MODEL_BASE_URL: url,
    MODEL_NAME: model,
    MODEL_TOKEN: token,
  }
  const before = existsSync('.env') ? readFileSync('.env', 'utf8') : ''
  writeFileSync('.env', mergeEnv(before, values), { mode: 0o600 })
  chmodSync('.env', 0o600)
  console.log(
    '\nSaved to .env. Git ignores this file, so it will not be committed.',
  )
  console.log('Checking the connection with one short request…')
  await chat(values, {
    messages: [{ role: 'user', content: 'Reply with OK.' }],
  })
  console.log('It works. Next, run: npm run agent')
} catch (error) {
  console.error('\n' + error.message)
  process.exitCode = 1
} finally {
  ask.close()
}
