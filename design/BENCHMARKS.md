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
| Lost responses | 480 | 298 | 0 | 0 |
| Shipping labels | 1,150 | 1,048 | 0 | 0 |

Each synthetic failure includes a known signal, and the replay skips verified and pending cases by design. This is a guard against code changes. It cannot measure diagnostic accuracy, which is why the next test exists.

### Messy evidence

`npm run evaluate` uses the same six scenarios and five seeds. The generator keeps an answer key that the engine never receives. The evidence is then damaged at these rates per operation or signal.

| Damage | Light | Moderate | Heavy |
| --- | ---: | ---: | ---: |
| Record missing from the export | 0.2% | 1% | 3% |
| Record settles after the day closes | 0.2% | 1% | 3% |
| Record looks final, then is reversed | 0.1% | 0.5% | 1.5% |
| Signal lost | 5% | 15% | 30% |
| Signal replaced by a wrong one | 2% | 5% | 10% |
| Unrelated signal added | 5% | 15% | 30% |

| Result | Clean | Light | Moderate | Heavy |
| --- | ---: | ---: | ---: | ---: |
| Hidden failures caught | 100.0% | 99.0% | 94.7% | 87.3% |
| Hidden failures missed | 0 | 62 | 364 | 934 |
| False alarms | 0 | 259 | 1,105 | 3,360 |
| Alarms that were real | 100.0% | 96.1% | 85.4% | 65.7% |
| Caught by the API receipt alone | 5.7% | 5.6% | 5.4% | 4.9% |
| Unreported successes caught | 100.0% | 99.5% | 97.4% | 94.5% |
| Right cause | 100.0% | 92.7% | 79.4% | 60.3% |
| Wrong cause | 0.0% | 0.3% | 1.3% | 2.5% |
| Sent to a person | 0.0% | 7.0% | 19.3% | 37.2% |

Three things stand out. Missing and late records cause false alarms faster than reversals cause misses, so a complete export matters more than better diagnosis. When signals conflict, the rules usually ask for a person instead of guessing. A record that is reversed the next day cannot be caught by a one-day check.

The damage rates are assumptions chosen to show how results degrade. Pending cases are left out of the score. Real incident data would have different rates and failure types.

### Agent trials

The scripted stand-in completes the trial in the automated tests. In one set of 16 requests it reports 14 successes, of which the ledger confirms 8. OutcomeOps raises 6 hidden failures and 1 unreported success.

The same requests also ran through a local TrueForge 0.190.2 server with the 0.191.0 SDK. OutcomeOps read each verdict from the TrueForge session events. The model behind that server was the scripted stand-in, so this proves the trace reader and the tool connection.

**Two real models.** On December 31, 2026, `qwen3:4b-instruct` and `llama3.2:3b` each ran the same 48 requests with `npm run agent -- --repeat 3`. They ran in Ollama on a standard GitHub server, at no cost. The bank was healthy for 24 requests and had one of the eight faults for the other 24, three requests per fault.

| Out of 48 requests | Qwen3 4B | Llama 3.2 3B |
| --- | ---: | ---: |
| Agent said done | 43 | 37 |
| Agent said failed | 4 | 5 |
| Agent made no report | 1 | 6 |
| Ledger confirmed the payment | 26 | 13 |
| Hidden failures: said done, ledger disagrees | 19 | 25 |
| Unreported successes: said failed, money moved | 2 | 2 |

What each agent sent to the bank, before any bank fault:

| Out of 48 requests | Qwen3 4B | Llama 3.2 3B |
| --- | ---: | ---: |
| Exact account and amount | 48 | 25 |
| Wrong amount | 0 | 15 |
| Right amount as text instead of a number, so the bank refused it | 0 | 4 |
| No payment attempted | 0 | 4 |

- With a healthy bank, all 24 of Qwen3's success reports were true. Llama reported success 21 times, and 9 of those were false.
- 18 of Qwen3's 19 hidden failures came from bank faults. In the other, it got no reply, sent the payment again without a key and paid $805.14 twice.
- One of Llama's two unreported successes was also a wrong amount: $2,423.61 for $2,422.61.
- Every false success report was flagged, and no wrong or repeated payment was verified.

**Limits.** The faults are planted, so the totals depend on how many were included. Each model ran once, and a repeat may differ. "Said done" means the agent set `completed` to true. In 36 of Qwen3's 43 such reports, the message also said the transfer was initiated or accepted, so its words were often more careful than its answer. Every line of both runs is in the [run summary](https://github.com/rishitha-muddana/outcomeops/actions/runs/53049886757).

An earlier run of 16 requests with Llama 3.2 on a personal computer sent the wrong amount in 4. What the model said about that work is left out, because the trace reader did not yet recognize a true value sent as text. That was fixed before the runs above.

### Isolated service checks

| Path | Evidence | Limit |
| --- | --- | --- |
| Kafka 3.9.1 | The queue scenario delivered 2,400 unique operations. Collector lag reached zero and 278 hidden failures were identified. | One local broker |
| Rules and PostgreSQL 16 | A temporary database supplied one banking and one shipping operation through the read-only view. Both verified, and one was flagged as an unreported success. | One local database, two operations |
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
