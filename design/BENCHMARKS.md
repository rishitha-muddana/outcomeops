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

## Regression and integration results

`npm run benchmark` uses seeds 11, 29, 47, 89 and 137 for each workload. Counts below are aggregated over 12,000 operations per row. A regression is a changed verdict on a previously verified or pending operation. A second guard checks policy denials separately.

| Workload | Hidden failures | Simulated recoveries | Regressions | Denials changed |
| --- | ---: | ---: | ---: | ---: |
| Mapping regression | 1,456 | 1,274 | 0 | 0 |
| Consumer backlog | 1,437 | 1,255 | 0 | 0 |
| Pod memory pressure | 1,437 | 1,255 | 0 | 0 |
| Control day | 480 | 298 | 0 | 0 |

Each synthetic failure includes a known signal. Matching those labels checks routing and accounting logic. It cannot measure diagnostic accuracy on ambiguous production incidents.

### Isolated service checks

| Path | Evidence | Limit |
| --- | --- | --- |
| Kafka 3.9.1 | The queue scenario delivered 2,400 unique operations. Collector lag reached zero and 278 hidden failures were identified. | One local broker |
| Kafka and PostgreSQL | Two identical events created one operation. A later database revision settled it. A stale replay left the settled result unchanged. | Disposable database, one revision pair |
| Kubernetes 1.33.3 and etcd 3.5.21 | The API accepted a change from one to two desired replicas. A timeout restored one replica. The verification loop recognized a fixture-supplied status update. | Real API server, no worker nodes. Does not demonstrate actual pod recovery. |
| TrueForge | A local 0.190.2 server created a session and streamed a completed advisory using the 0.191.0 SDK and a local Qwen model. | One mapping incident. No hosted tenant or production agent was used. |
| Provider billing | Contract tests exercise pagination, project matching and USD totals. | No live billing credentials or charges |

### Model comparison

Two small quantized language models were run through a local chat-completions adapter using CPU inference and the six probes in [agent.js](../runtime/agent.js). Each output had to match a single diagnostic code exactly. Extra text counts as an error.

| Configuration | Exact matches | Total inference request time |
| --- | ---: | ---: |
| Qwen2.5 0.5B Instruct Q4_K_M | 2 / 6 | 2.119 s |
| SmolLM2 360M Instruct Q4_K_M | 0 / 6 | 6.499 s |

The trial included both classification and formatting failures. For example, the first model recognized an ambiguous example but included an explanation after the code. The results support keeping the rule-based verification and approval path independent of model text. Timings reflect one run, the specific adapter and host. They should not be generalized to other models or providers.
