# OutcomeOps

**An agent says the transfer went through. Does the ledger agree?**

[Open the interactive sandbox](https://rishitha-muddana.github.io/outcomeops/) · [Local runtime](design/RUNTIME.md) · [Product proposal](design/PRODUCT_PROPOSAL.md) · [Architecture](design/ARCHITECTURE.md) · [Benchmark](design/BENCHMARKS.md)

OutcomeOps reconciles agent traces, API receipts and downstream records by operation ID. It flags silent failures, groups diagnostic evidence and estimates how a proposed change could affect successful outcomes and review costs.

![Overview of the synthetic mapping regression with hourly execution and verification trends](design/overview.png)

## Try a 90-second investigation

1. **Overview.** In the default synthetic day, the agent reports 99.0% success. The ledger verifies 87.2%. The gap widens after a 10:00 UTC deployment.
2. **Verification.** Open `OP-86398`. The API accepted the transfer. The ledger rejected it. A matching adapter event identifies a missing account field.
3. **Investigation.** Look for the version associated with that signal. All 179 matching failures occurred on v2.4.
4. **Simulation.** Select **Validate destination** at 100% coverage. Compare 2,092 verified operations with 2,271 in the simulated result. Lower coverage to challenge the assumption.
5. **Costs and Autonomy.** Change the price of manual review. Compare a read-only statement request with a transfer that requires approval even at perfect observed accuracy.

Switch to **Consumer backlog**, **Pod memory pressure**, or **Control day** to investigate different conditions. Select **Demo data** to download a snapshot or import de-identified JSON. The browser processes data in memory.

## Operations

Open **Operations** to review a proposed repair, approve an isolated rehearsal and inspect the verified changes. The regression benchmark exercises 48,000 synthetic operations in the browser.

The optional local runtime adds a SQLite archive, Kafka ingestion, PostgreSQL reconciliation, a deployment monitor, guarded replica changes, provider cost tracking and model-assisted diagnosis. The [runtime guide](design/RUNTIME.md) describes the data boundaries and how to reproduce the service tests.

## Run locally

Use Node.js 22.16+ or 24. The public sandbox needs no credentials. The local runtime creates SQLite storage on first start.

```sh
npm ci --ignore-scripts
npm test
npm start
```

Visit [localhost:8080](http://127.0.0.1:8080/). The server binds to loopback. Run it only on a trusted, single-user workstation. GitHub Pages serves the same console directly from `main /docs`. The local REST API and optional MCP tools run separately.

```sh
node scripts/report.js
node scripts/report.js --sample queue > queue.local.json
node scripts/report.js queue.local.json
```

See [snapshot format and integration instructions](design/INTEGRATIONS.md) to connect a local MCP client, run the browser tests or submit a snapshot to the local API.

## Scope

All built-in banking data is synthetic. The public console never contacts a cluster or model. Its replays estimate recoverable cases from recorded signals using explicit rules. In the local runtime, optional models offer advice and report exact-code scores. Only the separate, explicitly enabled deployment control can modify a configured Kubernetes deployment after a human confirms the specific change. No component executes payments.

Built by [Rishitha Muddana](https://github.com/rishitha-muddana). Inter is distributed under its [SIL Open Font License](docs/assets/Inter-LICENSE.txt).
