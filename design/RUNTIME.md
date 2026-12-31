# OutcomeOps runtime guide

The same project has two entry points. [GitHub Pages](https://rishitha-muddana.github.io/outcomeops/) runs the browser-only sandbox. A local Node service adds the **Operations** monitor, saved snapshots, diagnostics and controlled recovery. Neither needs access to customer systems to run the default example.

## Start here

Use Node 24. Install from the lockfile and launch the loopback server.

```sh
npm ci --ignore-scripts
npm test
npm run benchmark
npm run local
```

Open [localhost:8080](http://127.0.0.1:8080/#operations). Copy [.env.example](../.env.example) to `.env` for optional integrations. Restart after changing settings. The file is ignored by Git. Never put keys, account information, uploaded data or local storage under `docs/`. Only anonymous, synthetic or approved de-identified test data belongs in this project.

1. Review and approve a rehearsal on the synthetic mapping regression. Compare before and after. Discard it to return to the baseline.
2. Save a snapshot, change scenarios, and restore the saved result. Raw snapshots are stored only on the local server when explicitly saved or ingested. Domain rules are recalculated with the saved configuration.
3. When an external feed is configured, click an ingested day to load a point-in-time snapshot. The service monitor refreshes every ten seconds. Reopen that day to refresh the analysis after more events arrive.

## Live ingestion

For a disposable local test with Docker Compose, start the two services, wait for Kafka to elect its controller and PostgreSQL to accept connections, then run the smoke test.

```sh
docker compose -f deploy/compose.yml up -d
npm run test:services
```

The test uses the loopback Kafka broker and PostgreSQL on port 5463. It creates a unique topic and a private temporary SQL schema. It drops only its own schema. The topic remains in the disposable broker. The sandbox password and plaintext Kafka listener are exclusively for the loopback fixture.

To see a full queue incident, run `npm run feed` to create the sample topic with 2,400 messages. Use the following settings and start or restart the console.

```dotenv
KAFKA_BROKERS=127.0.0.1:9092
KAFKA_TOPIC=outcomeops-demo
KAFKA_GROUP=outcomeops-v2
```

The consumer starts at the earliest record for a new group, then resumes committed offsets. Keep its SQLite file with that group. After replacing the database, use a fresh group to rebuild the snapshot. Check **Operations** for the count and lag. Rerunning the publisher is idempotent. Stop the sandbox with `docker compose -f deploy/compose.yml down`.

For external brokers use TLS and optionally SASL/PLAIN via KAFKA_USER and KAFKA_PASSWORD. Set KAFKA_CA to a PEM file for a private CA. The collector does not create missing topics. Inspect partition and offset in runtime history if an invalid event interrupts processing. Correct the upstream data or replay a clean topic rather than silently skipping financial records.

### Input contract

Each event is a complete revision of one operation. Its date, run, ledger and signals use the [snapshot schema](INTEGRATIONS.md). Emit the full ledger and signal arrays even if only one field changed. The example below is pending for the grace period and becomes missing if no later version arrives.

```json
{"date":"2026-12-18","revision":1,"run":{"id":"OP-1","minute":120,"workflow":"Transfer","version":"v2.4","agentOk":true,"accepted":true,"account":"A-7","cents":750,"attempts":1,"tokens":740,"providerUsd":0.003},"ledger":[],"signals":[]}
```

Kafka and PostgreSQL must share the same operation IDs, payloads and monotonically increasing revisions. An older revision is ignored. Within one revision, JSON object keys may arrive in any order. Different field values or reordered arrays cause a conflict. An event and its receipt index commit together. Each UTC day supports 10,000 runs and up to 30,000 signals and ledger entries each. Days are independent. Late events replace the original day's revision, but there is no automatic cross-midnight settlement window.

For PostgreSQL, have the database owner supply a scoped view named `outcomeops_events` with one JSONB column named `event`. See [development SQL](../deploy/ledger.sql). Set LEDGER_DATABASE_URL for a read-only principal with SELECT on that view. Use a verified TLS connection outside the disposable test. The service polls the view in a read-only transaction and rejects results exceeding 10,000 rows. It never migrates an external database.

For workflows beyond banking, set OUTCOMEOPS_RULES to a JSON file such as [shipping-rules.json](../examples/shipping-rules.json) and restart. The server stops with an error if the file is invalid. Rules sent inside an event are ignored. See [success rules](INTEGRATIONS.md#success-rules).

## Agent trials

The trial gives an agent 16 payment requests per set. Half meet a healthy bank and half meet one of eight faults. Nothing leaves your computer except the calls to the model you choose.

1. Run `npm run agent -- --scripted` first. It follows fixed rules, needs no key and shows the full report. It is not an AI model.
2. Run `npm run setup` in your own terminal to choose Ollama, OpenAI, Anthropic, OpenRouter or another OpenAI-compatible service. The model must support tool calls. The key is hidden as you type and saved to `.env` with owner-only permissions. To use a different key later, run it again.
3. Run `npm run agent`. Each request is limited to eight model calls. A hosted provider may charge for them, so set a spending limit there first. A local model gets five minutes per reply and a hosted one gets 90 seconds. If a reply takes longer, the trial stops and keeps the finished requests.

The report compares what was broken, what the agent said and what the record shows. It lists separately any case where the agent itself went wrong, such as sending the wrong amount. The model's exact words and amounts are saved in `data/agent-details.json`. Import `data/agent-run.json` to inspect each case, or add `--save` to see the day in the local console. Use `--repeat` for more sets.

For TrueForge, set TRUEFORGE_BASE_URL and TRUEFORGE_MODEL and add `--trueforge`. The trial registers a temporary tool server, runs one session per request, reads the session events back and removes the registration. TrueForge blocks loopback addresses by default. On a development server only, start it with `OUTBOUND_URL_ALLOWED_HOSTS='["127.0.0.1"]'`.

## Diagnostics and experiments

- **Direct model.** Configure MODEL_BASE_URL including the /v1 prefix, MODEL_NAME and optional MODEL_TOKEN. An OpenAI-compatible chat completions endpoint receives structured evidence with no raw IDs, amounts, account numbers or free-form log lines. HTTP is limited to loopback. The provider must support temperature and max_tokens.
- **TrueForge.** Run an authorized [TrueForge instance](https://github.com/truefoundry/trueforge). Configure a model provider in its settings. Set TRUEFORGE_BASE_URL, optional TRUEFORGE_TOKEN and either TRUEFORGE_MODEL using the registered provider/model name or TRUEFORGE_AGENT for a saved read-only agent. A named agent takes priority. Use an agent with no write-capable tools. The SDK creates a session and consumes its turn stream. Only a completed result is accepted. See the [SDK flow](https://github.com/truefoundry/trueforge/blob/main/docs/api/use-agent.mdx).
- **Automatic advice.** Optional AUTO_DIAGNOSE=model or AUTO_DIAGNOSE=trueforge requests advice for current-day ingested exceptions. An unchanged leading signal and count suppress repeats for that day. Calls are at least 15 minutes apart across persisted requests. External providers can charge for calls and retain prompts. Leave this setting off until approved.
- **Model comparison.** Set CHALLENGER_MODEL to a second model served by the same endpoint. Compare models makes 12 requests, six per model. A trial must return the exact expected code. The UI displays outputs, correctness, timing and provider-reported usage when available. The six probes are smoke tests, not a statistically representative evaluation.
- **MCP.** The optional Python server described in [Integrations](INTEGRATIONS.md) exposes three read-only tools. It uses a configured export or synthetic scenario, independently of the live service. Save the selected snapshot as JSON for consistent inputs across clients.

The diagnostic path groups compatible signals, looks up the leading example, counts prior similar investigations, checks available telemetry and calculates a bounded replay. Collector lag describes the monitoring consumer, not necessarily the upstream application. A model can suggest a check but cannot authorize changes.

## Costs and admission

The console prefers a run's reported USD charge and otherwise estimates inference cost using token usage. API attempts and reviewer time are added separately. Configure BILLING_PROJECT and BILLING_ADMIN_KEY only with authorization to call the [OpenAI organization costs endpoint](https://platform.openai.com/docs/api-reference/usage/costs). The service polls a project-scoped UTC-day total every five minutes and displays it separately. This amount can include other work, lag usage and differ from the sum of run charges. It is never added a second time. Keep the privileged key out of the browser.

The runtime reassesses the latest ingested day every ten seconds. Its admission check returns HTTP 403 for stale evidence, unhealthy feeds, unknown workflows, sensitive actions and insufficient evidence. Only workflows whose rule sets approval to false are eligible. Among the built-in ones, that is the supervised statement request. A workflow with unreported successes is held. A fresh sample must be present within 15 minutes, collector lag must be zero when configured, and the default evidence thresholds must pass. Editing simulation settings does not relax this gate. It governs this API only. An external caller must honor denials. No transaction endpoint is exposed.

## Kubernetes deployment control

Use an isolated workload and a short-lived credential. Set KUBE_URL to an HTTPS API origin, KUBE_NAMESPACE, KUBE_DEPLOYMENT, KUBE_CA if needed and KUBE_TOKEN_FILE to the rotating bearer credential file. The monitor reports desired, ready, observed and available replica counts. [reader.yaml](../deploy/reader.yaml) is an example narrowly scoped to sandbox/worker.

Scaling defaults to off. To use this optional feature, an authorized operator must separately grant the [scale role](../deploy/scaler.yaml) and set KUBE_ALLOW_SCALE=true. Use only a stateless workload with capacity headroom and no competing autoscaler. Increasing replicas may incur costs.

1. **Prepare scale request** records a specific, healthy target with one to four replicas. The sole proposed change is one additional replica.
2. Review the target, then explicitly reject or confirm the requested count. Requests expire in five minutes. The server consumes the approval once and compares deployment identity, generation and resource version before writing to the scale subresource.
3. The worker checks readiness for up to 20 polls with three-second pauses. On timeout, it restores the original count only if the generation, identity and target still match. It then checks the rollback independently. Unexpected concurrent updates prevent further writes.
4. If a request is interrupted, the result is uncertain or a plan remains executing, inspect the deployment directly before deciding on another change. Never assume recovery from a successful API receipt.

A recovery rehearsal in the browser is always isolated. It cannot exercise the cluster. No API accepts shell commands or arbitrary Kubernetes resource targets.

## Operational boundaries

The runtime is a single-operator development tool. It binds to loopback and guards its control endpoint with a random per-process session value and origin checks. Those checks are not multi-user authentication. Do not expose the server through a public tunnel. The SQLite file contains plaintext ingested records, saved reports and model output. Store it on protected storage, define a retention policy and exclude it from version control. Before a production deployment add authenticated roles, tenant boundaries, managed secrets, retention, backups and incident ownership.
