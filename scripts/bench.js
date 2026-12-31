import { benchmark } from '../docs/lib/benchmark.js'
const results = benchmark()
console.table(results)
if (
  results.some(
    (r) => r.regressions || r.protectedChanges || r.matched !== r.labeled,
  )
)
  process.exitCode = 1
