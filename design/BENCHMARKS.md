# Reproducible sandbox results

Run `node scripts/report.js` and `npm test`. The default generator uses seed 41 and 100 operations per hour for a single UTC day. No external model is used. This is a functional benchmark of the example data and rules.

| Measure | Observed | Destination fix, full simulated coverage |
| --- | ---: | ---: |
| Operations | 2,400 | 2,400 |
| Agent-reported success | 2,376 | 2,376 |
| API accepted | 2,360 | 2,360 |
| Verified | 2,092 | 2,271 |
| Pending | 2 | 2 |
| Exceptions | 306 | 127 |
| Hidden failures | 282 | 103 |
| Estimated total cost | $482.85 | $214.35 |
| Estimated cost per verified result | $0.231 | $0.094 |

The intervention assumes every one of the 179 eligible missing-field cases would have posted successfully with the destination preserved. The comparison covers the same cohort. It is not a production performance or savings claim.

Cost uses $4 per million total tokens, $0.002 per API attempt and $1.50 per exception reviewed. The modeled savings come entirely from 179 avoided reviews. Set review cost to zero to see the sensitivity. The comparison assumes no additional validation overhead.

To reproduce in the UI, start on Mapping regression, select all workflows, restore defaults in Settings, then run only Validate destination at 100% coverage.
