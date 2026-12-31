# Interfaces and test guide

For live adapters and the persistent runtime, see [Runtime](RUNTIME.md).

## Snapshot contract

Use the console's **Demo data** menu or `node scripts/report.js --sample release` to generate an example. The built-in scenarios are release, control, queue and memory. A minimal record looks like this.

```json
{
  "schema": 1,
  "date": "2026-12-18",
  "runs": [{"id":"OP-1","minute":100,"workflow":"Transfer","version":"v2.4","agentOk":true,"accepted":true,"account":"A-7","cents":750,"attempts":1,"tokens":740}],
  "ledger": [{"id":"OP-1","minute":101,"ref":"TX-1","account":"A-7","cents":750,"status":"rejected"}],
  "signals": [{"id":"OP-1","minute":101,"source":"Adapter","code":"FIELD_MISSING"}]
}
```

- Use pseudonymous identifiers containing up to 48 ASCII letters, digits, periods, underscores or hyphens. Run IDs and ledger references must each be unique. Each signal and ledger record references a run by ID.
- All times are minute offsets from midnight UTC, evaluated at 23:59 unless an optional integer `asOf` cutoff in minutes is supplied. Optional `run.providerUsd` replaces the estimated token cost for that run. Entries are final states by reference. Amounts are integer USD cents.
- Workflows are Transfer, Refund and Statement. Ledger states are posted, pending or rejected. Supported signals are listed in [the validator](../docs/lib/contract.js).
- Maximum 10,000 operations and 30,000 records in each supporting collection. Browser and HTTP imports have an 8 MiB limit. Strip unused fields and any identifying data before importing or sharing snapshots.

## Local HTTP interface

Start with `npm start`. The following examples use a POSIX shell.

```sh
curl -fsS 'http://127.0.0.1:8080/api/sample?scenario=release' > demo.local.json
node -e "console.log(JSON.stringify({snapshot:require('./demo.local.json'),selected:['FIELD_MISSING'],coverage:100}))" > request.local.json
curl -fsS -H 'Content-Type: application/json' --data-binary @request.local.json http://127.0.0.1:8080/api/report
curl -fsS -H 'Content-Type: application/json' --data-binary @request.local.json http://127.0.0.1:8080/api/replay
```

Both endpoints accept an optional settings object with the same keys as [engine defaults](../docs/lib/engine.js). The batch CLI accepts a snapshot path followed by an optional settings JSON path.

## Optional MCP integration

With Node on PATH, install the Python SDK in a Python 3.12 virtual environment.

```sh
python -m pip install -r integrations/requirements.txt
python integrations/check_mcp.py
```

Configure a stdio client to launch the virtual environment's Python executable with the absolute path to `integrations/agent_tools.py` as its only argument. By default it uses the synthetic release scenario. Optionally configure OUTCOMEOPS_SCENARIO or point OUTCOMEOPS_FILE at a de-identified snapshot controlled by the operator. A calling agent cannot select the file.

Try asking your client to call summarize_outcomes, inspect the leading example with inspect_operation, then call simulate_changes with FIELD_MISSING at 75% coverage. Have it identify observations and assumptions separately. Tool results may reach the configured model provider. Use synthetic data only for public demonstrations.

## Browser checks

With the server running in another terminal:

```sh
python -m pip install playwright
python -m playwright install chromium
python tests/browser.py http://127.0.0.1:8080/
```

CI also checks the static site under a project subpath at three viewport widths.
