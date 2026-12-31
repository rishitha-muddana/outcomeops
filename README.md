# OutcomeOps

**An AI agent says the transfer went through. Does the bank’s ledger agree?**

OutcomeOps checks whether an AI agent completed a customer’s request. It brings the agent’s report, the API response and the final business record together so engineers and operations teams can spot failures and test fixes.

[**Open the interactive demo**](https://rishitha-muddana.github.io/outcomeops/) · [TrueFoundry proposal](#the-product-idea-for-truefoundry) · [Architecture](#how-it-works) · [Run locally](#run-locally)

## A transfer that looked successful

In the banking demo, the payments API accepted a **$569.03** transfer at 23:58 UTC. The agent reported success. One minute later, the bank’s ledger rejected the transfer. The adapter that translated the request had dropped the destination account field.

OutcomeOps calls this a **hidden failure**. A customer relying on the agent’s reply could believe the money had moved.

It also catches the reverse. In the **Lost responses** scenario the bank posts the money, but the reply never reaches the agent. The agent says the transfer failed, and a retry would pay twice. OutcomeOps finds **179** of these **unreported successes** and warns against retrying.

In the demo’s 2,400 synthetic operations, the agent reported **99.0% success**. The ledger verified **87.2%**. OutcomeOps found **282 hidden failures** and kept two pending operations separate.

[![OutcomeOps dashboard showing the gap between reported and verified success after the v2.4 rollout, with transfer OP-86398 marked rejected](design/overview.png)](https://rishitha-muddana.github.io/outcomeops/)

## The product idea for TrueFoundry

My proposal for TrueFoundry is to show **the verified business outcome alongside each agent trace**. A trace shows the steps an agent took. I built OutcomeOps to explore how an engineer could open that same run and see the evidence of what happened in the customer’s system.

Each team defines which record proves completion, how to match it to a run and how long to wait. The bank requires exactly one posting for the requested amount and destination. The **Shipping labels** scenario uses different rules and checks for a carrier pickup after an agent creates a label. Edit the rules under **Verification** or keep them in [a file](examples/shipping-rules.json).

This independent prototype reads TrueForge session traces and can ask TrueForge for diagnostic advice. The [product proposal](design/PRODUCT_PROPOSAL.md) explains how I would test the idea with a customer in a read-only pilot.

## Investigate the incident in 90 seconds

Open the [demo](https://rishitha-muddana.github.io/outcomeops/) with **Mapping regression** and **All workflows** selected. No sign-in or API key is required.

1. In **Overview**, open `OP-86398` under **Recent hidden failures**. Compare the agent report, API receipt and ledger verdict. Look for the adapter error `FIELD_MISSING`, then close the details.
2. In **Investigation**, find **Missing account field**. All 179 matching rejections occurred on version 2.4. Start by checking how that release handled the destination field.
3. Choose **Test fix** on that row. In **Simulation**, keep **Validate destination** at 100% assumed coverage and select **Run comparison**. At 100% the replay recovers 179 cases. Try 50% and the same sample recovers 89.

| Metric | Original sample | Replay at 100% coverage |
| --- | ---: | ---: |
| Verified operations | 2,092 | 2,271 |
| Verified success rate | 87.2% | 94.6% |
| Hidden failures | 282 | 103 |
| Estimated cost per verified outcome | $0.231 | $0.094 |

At full coverage, the replay assumes all 179 affected requests would have succeeded with the destination preserved. The estimated **$268.50** in savings comes entirely from avoiding 179 manual reviews at 1.50 USD each. Set the review price to zero in **Settings** and run the comparison again to see the savings disappear. No payment is sent or retried.

## Five ways to evaluate a workflow

| Question | Where to look | How it works |
| --- | --- | --- |
| Did the request complete? | [Verification](https://rishitha-muddana.github.io/outcomeops/#verify) | Checks the operation ID, matching fields and record count set by each workflow’s rule. Missing records stay pending for 30 minutes by default. |
| Where should I investigate? | [Investigation](https://rishitha-muddana.github.io/outcomeops/#investigate) | Groups failures by compatible signals and software version. Competing explanations go to manual review. |
| Would a change help? | [Simulation](https://rishitha-muddana.github.io/outcomeops/#simulate) | Replays five possible fixes on a copy of the records. Pending cases and policy denials stay unchanged. |
| What does a completed task cost? | [Costs](https://rishitha-muddana.github.io/outcomeops/#cost) | Divides total model, API and manual review costs by verified outcomes. Exceptions and unreported successes each need a review. Failed attempts count toward total cost. |
| Which workflows need human approval? | [Autonomy](https://rishitha-muddana.github.io/outcomeops/#autonomy) | Checks sample size, confidence and critical errors. Transfers and refunds always require approval. Other workflows require it unless their rule says otherwise. |

Switch the scenario to **Consumer backlog**, **Pod memory pressure**, **Lost responses**, **Shipping labels** or **Control day** to compare different failure patterns.

In [**Operations**](https://rishitha-muddana.github.io/outcomeops/#operations), review a proposed fix, approve a rehearsal and inspect the result. You can also run the regression benchmark, test the checks on messy evidence or compare a recorded TrueForge response with the evidence.

## Test it with a real agent

An agent receives requests such as “Please send $569.03 to account A-7421” and carries them out against a pretend bank. The bank breaks in eight ways, such as dropping a field, posting twice or losing the reply. OutcomeOps compares the agent’s trace and the bank’s ledger with the original request, so it also catches mistakes the agent makes by itself.

```sh
npm run agent -- --scripted   # free, fixed rules, no AI model
npm run setup                 # choose a model and enter your key
npm run agent                 # 16 requests, at most 128 model calls
```

`npm run setup` hides the key as you type and stores it in `.env`, which Git ignores. Ollama works without a key. Add `--trueforge` to run the same requests through a TrueForge server and read its session traces. See the [runtime guide](design/RUNTIME.md#agent-trials).

## How it works

The browser and the local Node.js service share the same [verification engine](docs/lib/engine.js). The operation ID connects the request, the ledger entry and any diagnostic signals.

```mermaid
flowchart TD
    R[Success rules for each team] --> E
    A[Agent trace and API receipt] --> D[Match by operation ID]
    B[Bank ledger] --> D
    C[Application and infrastructure signals] --> D
    D --> E[Check the business outcome]
    E --> F[Investigate exceptions]
    E --> G[Calculate cost and review autonomy]
    F --> H[Replay a proposed fix]
    H --> I[Compare with the original results]
```

### Browser demo and local integrations

The public demo runs in your browser with synthetic data. You can also import a de-identified JSON snapshot. The demo never connects to a live model, database or cluster.

The local service adds a REST API and a SQLite archive for ingested events, saved snapshots and review history. The following integrations are optional.

| Integration | Purpose and safeguards |
| --- | --- |
| Kafka and PostgreSQL | Consume events and read settlement updates from a database view. SQLite tracks revisions so duplicate or older events cannot overwrite a settlement. |
| TrueForge and model APIs | Request advice using a summary without account numbers, amounts or transaction IDs. An OpenAI-compatible endpoint also supports a six-case model comparison. |
| Model Context Protocol (MCP) | A separate Python server exposes three read-only tools to summarize a snapshot, inspect an operation and simulate changes. |
| Kubernetes | Monitor a deployment. After explicit human approval, add one replica. If it fails to become ready, roll back only when the deployment still matches the approved change. |

**Why keep verification separate from model advice?** In a local TrueForge test, the model mistook `FIELD_MISSING` for a field name. The rule correctly identified it as an error code pointing to the destination account. Model output cannot mark a transfer complete or authorize a deployment change.

## Run locally

Use Node.js 24. The default setup needs no service credentials.

```sh
git clone https://github.com/rishitha-muddana/outcomeops.git
cd outcomeops
npm ci --ignore-scripts
npm start
```

Open [localhost:8080](http://127.0.0.1:8080/). To enable connectors, follow the [runtime guide](design/RUNTIME.md), configure a local `.env` from [.env.example](.env.example) and use `npm run local`.

### Tests and benchmarks

Run these commands from the repository root in a second terminal.

```sh
npm test
npm run benchmark
npm run evaluate
node scripts/report.js
```

The benchmark replays every repair rule across **72,000 synthetic operations** in six scenarios. It guards against code changes: no verified or pending verdict may change, and no policy denial may be overturned.

The evaluation is the harder test. It removes, delays and reverses records and adds misleading signals, then scores OutcomeOps against an answer key it never sees.

| Evidence | Hidden failures caught | Alarms that were real | Right cause | Wrong cause | Sent to a person |
| --- | ---: | ---: | ---: | ---: | ---: |
| Clean | 100.0% | 100.0% | 100.0% | 0.0% | 0.0% |
| Light damage | 99.0% | 96.1% | 92.7% | 0.3% | 7.0% |
| Moderate damage | 94.7% | 85.4% | 79.4% | 1.3% | 19.3% |
| Heavy damage | 87.3% | 65.7% | 60.3% | 2.5% | 37.2% |

Trusting the API receipt alone would catch about 5% of the same failures. The [damage rates](design/BENCHMARKS.md#messy-evidence) are my assumptions, so these figures show how the checks degrade and do not predict production results. The [GitHub Actions workflow](.github/workflows/ci.yml) also checks the browser interface, MCP tools, Kafka delivery and PostgreSQL settlement.

<details>
<summary>Generate and analyze a Kafka backlog example offline</summary>

```sh
node scripts/report.js --sample queue > queue.local.json
node scripts/report.js queue.local.json
```

Import the same file through **Demo data** to inspect the results in the browser. See the [snapshot format and API examples](design/INTEGRATIONS.md).

</details>

## Scope and next steps

The prototype analyzes one UTC day at a time and assumes a single final record per operation. A ledger record that matches no agent run is rejected as invalid input, not reported. Real deployments need rules for settlement across days, reversals and multiple accounting entries. The local service is for one operator on a trusted workstation. Live provider billing and recovery on Kubernetes worker nodes still need validation.

For a first pilot, I would run the checks alongside an operations team’s existing review process and compare missed failures, false alarms and time to diagnose each incident.

[Architecture decisions](design/ARCHITECTURE.md) · [Runtime setup](design/RUNTIME.md) · [API and MCP guide](design/INTEGRATIONS.md) · [Test results and limitations](design/BENCHMARKS.md)

Built by [Rishitha Muddana](https://github.com/rishitha-muddana). Inter is distributed under the [SIL Open Font License](docs/assets/Inter-LICENSE.txt).
