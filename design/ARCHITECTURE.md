# Architecture and decisions

One pure JavaScript engine runs in the browser and Node. A snapshot contains separate collections so that an agent report never becomes evidence of a completed posting by itself.

```mermaid
flowchart TD
  A[Agent traces] --> J[Operation ID join]
  B[Ledger snapshot] --> J
  C[Operational signals] --> J
  J --> V[Verification]
  V --> I[Incident grouping]
  I --> S[Offline simulation]
  V --> E[Cost accounting]
  V --> R[Autonomy review]
  S --> E
```

| Component | Responsibility |
| --- | --- |
| docs/lib/rules.js | Define what counts as done for each workflow, and the signals that can explain a failure |
| docs/lib/contract.js | Enforce schema, linked IDs, record uniqueness and data bounds |
| docs/lib/sample.js and docs/lib/shipping.js | Generate repeatable traffic for six scenarios, with a separate answer key |
| docs/lib/evaluation.js | Damage the evidence and score the engine against the answer key |
| docs/lib/engine.js | Verify records, rank signal groups, replay changes, price outcomes and assess readiness |
| docs/app.js and docs/lib/visuals.js | Render the console, details, chart and exports |
| server.js and scripts/report.js | Expose the engine through local HTTP and batch interfaces |
| integrations | Expose three read-only tools over MCP stdio |
| lab | Run an agent against a pretend bank and turn its trace into a run record |

## Verification order

Each workflow names the states that mean done, waiting or failed, the fields that must match and an optional waiting time. The steps below use banking terms.

1. Multiple posted records are duplicates under this single-posting contract.
2. A posted amount or destination discrepancy is a mismatch. A matching posting alongside another state is a conflict.
3. One matching posting is verified even if the agent timed out.
4. Missing and pending records remain pending for the grace window after the request. At its boundary they become missing or overdue.
5. Only rejected records means rejected.

Hidden failures are reported successes with a final exception. Unreported successes are the reverse: the agent reported failure, but at least one completed record exists. They keep their verdict, need a review and hold back autonomy. Pending cases and reverse discrepancies explain why subtracting two percentage displays can give a different number.

Each signal is matched to an operation and compatible verdict. Missing or competing explanations require investigation. The interface shows version counts, not proof of causation. Joining and scanning the collections are linear in record count. Sorting runs adds O(n log n) time.

## Trade-offs

- Snapshots are auditable and reproducible. The Kafka consumer uses committed offsets and the store accepts late corrections for an existing day. The one-day model cannot follow weekend settlement, reversals or corrections across days.
- A read-only statement uses a zero-value completion receipt. Real financial systems can legitimately post multiple accounting legs. Map them to one authoritative result before ingestion.
- Replays model proposed repairs. They preserve pending cases and policy denials. They do not predict regressions on new data. Coverage is a deterministic hash bucket, so the realized share can vary.
- Rules come from the operator. A snapshot can carry its own rules for offline analysis, but the live server reads them only from OUTCOMEOPS_RULES and ignores any sent with an event. Transfers and refunds cannot be exempted from approval, built-in signals cannot be redefined, and labels containing markup are refused.
- The requested account and amount come from the customer’s request, not from the agent’s tool call. Otherwise an agent that typed the wrong amount would agree with its own mistake.
- Autonomy review uses the lower endpoint of a 95% Wilson interval, a minimum sample and a hard stop for critical exceptions. Correlated incidents weaken independence assumptions. No access control is changed.
- The static console keeps imported records in memory. It saves a short, aggregate rehearsal history in browser storage. The local server persists ingested records, saved snapshots and audit history in SQLite. Keep the server on a trusted loopback interface.

## Local runtime

```mermaid
flowchart TD
  K[Kafka] --> S[SQLite event store]
  P[PostgreSQL view] --> S
  S --> R[Reconciliation]
  R --> G[Admission check]
  R --> A[Advisory diagnosis]
  A --> T[TrueForge or model endpoint]
  R --> D[Local console]
  D --> H[Human confirmation]
  H --> C[Versioned replica change]
  C --> V[Readiness or rollback]
  V --> S
```

The same Node process serves loopback requests and refreshes connector status. No credentials enter the static client. The optional model path filters evidence before constructing the prompt. Its output cannot grant admission or issue cluster commands.

## Next validation steps

Benchmark triage with and without the tool on independently labeled incidents. Add settlement windows spanning multiple days and separate posting contracts for different payment types before a live customer pilot.
