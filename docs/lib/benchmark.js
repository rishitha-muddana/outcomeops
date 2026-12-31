import { sample, scenarios } from './sample.js'
import { verify, metrics, replay, diagnose, failed } from './engine.js'
import { repairs } from './rules.js'

// The generator emits independent failure labels. Verify across different traffic draws.
export function benchmark(settings = {}) {
  return Object.entries(scenarios).map(([key, label]) => {
    let n = 0,
      hidden = 0,
      verified = 0,
      resolved = 0,
      regressions = 0,
      protectedChanges = 0,
      matched = 0,
      labeled = 0
    for (const seed of [11, 29, 47, 89, 137]) {
      const data = sample(key, seed),
        rs = verify(data, settings)
      const m = metrics(rs, settings)
      const { book } = rs[0]
      const after = replay(rs, repairs(book))
      n += m.n
      hidden += m.hidden
      verified += m.verified
      rs.forEach((r, i) => {
        const changed = r.status !== after[i].status
        if (changed && ['Verified', 'Pending'].includes(r.status)) regressions++
        if (changed && r.signals.some((s) => book.signals[s.code].protected))
          protectedChanges++
        if (changed && after[i].status === 'Verified') resolved++
        if (r.signals.length === 1 && failed(r)) {
          labeled++
          if (diagnose(r) === r.signals[0].code) matched++
        }
      })
    }
    return {
      key,
      label,
      n,
      hidden,
      verified,
      resolved,
      regressions,
      protectedChanges,
      matched,
      labeled,
    }
  })
}
