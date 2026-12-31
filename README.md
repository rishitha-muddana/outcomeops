# OutcomeOps

**An agent says the transfer went through. Does the ledger agree?**

[Open the interactive sandbox](https://rishitha-muddana.github.io/outcomeops/) · [Product proposal](design/PRODUCT_PROPOSAL.md) · [Architecture](design/ARCHITECTURE.md) · [Benchmark](design/BENCHMARKS.md)

OutcomeOps reconciles agent traces, API receipts and downstream records by operation ID. It flags silent failures, groups diagnostic evidence and estimates how a proposed change could affect successful outcomes and review costs.

![Overview of the synthetic mapping regression with hourly execution and verification trends](design/overview.png)

## Try a 90-second investigation

1. **Overview.** In the default synthetic day, the agent reports 99.0% success. The ledger verifies 87.2%. The gap widens after a 10:00 UTC deployment.
2. **Verification.** Open `OP-86398`. The API accepted the transfer. The ledger rejected it. A matching adapter event identifies a missing account field.
3. **Investigation.** Look for the version associated with that signal. All 179 matching failures occurred on v2.4.
4. **Simulation.** Select **Validate destination** at 100% coverage. Compare 2,092 verified operations with 2,271 in the simulated result. Lower coverage to challenge the assumption.
5. **Costs and Autonomy.** Change the price of manual review. Compare a read-only statement request with a transfer that requires approval even at perfect observed accuracy.

Switch to **Consumer backlog**, **Pod memory pressure**, or **Control day** to investigate different conditions. Select **Demo data** to download a snapshot or import de-identified JSON. The browser processes data in memory.

## Run locally

Use Node.js 22.16+ or 24. No npm packages, database, credentials or model provider are needed for the core project.

```sh
npm test
npm start
```

Visit [localhost:8080](http://127.0.0.1:8080/). The server binds to loopback. GitHub Pages serves the same console directly from `main /docs`. The local REST API and optional MCP tools run separately.

```sh
node scripts/report.js
node scripts/report.js --sample queue > queue.local.json
node scripts/report.js queue.local.json
```

See [snapshot format and integration instructions](design/INTEGRATIONS.md) to connect a local MCP client, run the browser tests or submit a snapshot to the local API.

## Scope

All bundled events and banking data are synthetic. Diagnostic hypotheses come from explicit rules. Simulations change a copy of historical evidence and estimate an upper bound under selected assumptions. They cannot authorize payments, contact a bank, modify a cluster or certify an agent for deployment. No employment data or private APIs are used.

Built by [Rishitha Muddana](https://github.com/rishitha-muddana). Inter is distributed under its [SIL Open Font License](docs/assets/Inter-LICENSE.txt).
