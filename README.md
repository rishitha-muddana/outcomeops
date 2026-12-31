# OutcomeOps

**An AI agent says the payment went through. Did it?**

[![Reliability checks](https://github.com/rishitha-muddana/outcomeops/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/rishitha-muddana/outcomeops/actions/workflows/ci.yml)

AI agents can send payments, issue refunds and book shipments. They also report on their own work, and those reports can be wrong. OutcomeOps compares what an agent **said** with what the business's own records **show**, then helps you find the cause and test a fix.

**[Open the live demo](https://rishitha-muddana.github.io/outcomeops/)** (nothing to install, no sign-in) · [Run it yourself](#run-it-yourself) · [How it works](#how-it-works) · [Limits](#limits-and-next-steps)

[![OutcomeOps dashboard. The agent reports 99.0% success, the ledger confirms 87.2%, and 282 failures are hidden.](design/overview.png)](https://rishitha-muddana.github.io/outcomeops/)

*In this sample day of 2,400 synthetic operations, the agent reported 99.0% success. The bank's ledger confirmed only 87.2%.*

## The problem

A customer asks an agent to send **$569.03**. The payments API accepts the request, so the agent replies "done". One minute later the bank's ledger rejects the transfer, because a software update dropped the destination account. Nobody is told.

An agent's report can be wrong in two directions, and OutcomeOps looks for both.

| The agent said | What really happened | OutcomeOps calls it | Why it matters |
| --- | --- | --- | --- |
| "Done" | It failed, or was done wrongly | **Hidden failure** | The customer believes the money moved |
| "Failed" | It was completed | **Unreported success** | Trying again could pay twice |

Logs and API responses often miss both, because they show what the agent did and not how it ended. The answer is in the **system of record**: the ledger for a bank, or the carrier's scans for a shipper.

## What it does

| Question | Tab in the demo | What you get |
| --- | --- | --- |
| Did the work really get done? | [Verification](https://rishitha-muddana.github.io/outcomeops/#verify) | A verdict for every operation, with the evidence behind it |
| Why did it fail? | [Investigation](https://rishitha-muddana.github.io/outcomeops/#investigate) | Failures grouped by likely cause and software version |
| Would a fix help? | [Simulation](https://rishitha-muddana.github.io/outcomeops/#simulate) | A replay on a copy of the data. No payment is sent or retried |
| What does finished work cost? | [Costs](https://rishitha-muddana.github.io/outcomeops/#cost) | Cost per verified outcome, including failed attempts and human review |
| Can the agent work unsupervised? | [Autonomy](https://rishitha-muddana.github.io/outcomeops/#autonomy) | A recommendation for each workflow. Transfers and refunds always need human approval |
| How do I respond safely? | [Operations](https://rishitha-muddana.github.io/outcomeops/#operations) | Rehearse an approved fix and test how reliable the checks are |

## Try it in two minutes

Open the [demo](https://rishitha-muddana.github.io/outcomeops/) and follow one failed payment from start to finish.

1. **See the failure.** Under **Recent hidden failures**, open `OP-86398`. The agent reported success, but the ledger verdict is **Rejected**. The signal `FIELD_MISSING` points to the cause.
2. **Find the pattern.** Close it and open **Investigation**. The same problem caused 179 failures, all on version 2.4.
3. **Test a fix.** Choose **Test fix** on **Missing account field**, then **Run comparison**. Hidden failures drop from 282 to 103.
4. **See the opposite problem.** Return to **Overview** and change the scenario to **Lost responses**. The bank completed 179 transfers that the agent reported as failed.
5. **See another business.** Change the scenario to **Shipping labels**. A shipment only counts as done when the carrier scans the parcel.

<details>
<summary>What the fix comparison assumes</summary>

The replay assumes all 179 affected requests would have succeeded with the destination account preserved. The estimated cost per verified outcome falls from $0.231 to $0.094. That saving comes entirely from avoiding 179 manual reviews at an assumed $1.50 each. Set the review price to zero in **Settings** to see it disappear.

</details>

## How it works

```mermaid
flowchart LR
    A[What the agent said] --> D{Compare by operation ID}
    B[What the records show] --> D
    C[Your rules for done] --> D
    D --> G[Failed or reported wrongly]
    D --> E[Verified]
    D --> F[Still waiting]
    G --> H[Find the cause and test a fix]
```

1. **Collect.** Each request has an operation ID that links the agent's report, the final record and any error signals.
2. **Compare.** A record must match the customer's **original request**, not what the agent typed. An agent that sends the wrong amount cannot agree with its own mistake.
3. **Decide.** Fixed rules give the verdict. An AI model can suggest a cause, but it can never mark work as complete.

### Each team decides what "done" means

Banking rules are built in. Other teams describe their own in a short file. This one says a shipment is done when the carrier picks up the right number of parcels for the right destination within four hours.

```json
{
  "workflows": {
    "Shipment": {
      "system": "carrier",
      "record": "Carrier scan",
      "done": ["picked_up"],
      "waiting": ["label_created"],
      "failed": ["cancelled"],
      "match": { "destination": "id", "parcels": "count" },
      "grace": 240
    }
  }
}
```

See the [full example](examples/shipping-rules.json) and the [rules guide](design/INTEGRATIONS.md#success-rules).

## Run it yourself

You need [Node.js](https://nodejs.org) 24 and Git. No accounts or keys are required.

```sh
git clone https://github.com/rishitha-muddana/outcomeops.git
cd outcomeops
npm ci --ignore-scripts
npm start
```

Then open [http://127.0.0.1:8080](http://127.0.0.1:8080).

### Test a real AI agent

The project includes a pretend bank that breaks in eight ways, such as dropping a field, paying twice or losing its reply. An agent receives requests like "Please send $569.03 to account A-7421", and OutcomeOps checks what it did. No real money is involved.

**Without a model.** This uses fixed rules in place of an AI, so you can see the report right away.

```sh
npm run agent -- --scripted
```

**With a free model on your computer.** Install [Ollama](https://ollama.com/download), then run:

```sh
ollama pull qwen3:4b-instruct
npm run setup
npm run agent
```

In setup, choose **1** for Ollama and enter `qwen3:4b-instruct`. No API key is needed. Keep the `-instruct` ending. Plain `qwen3:4b` writes out its reasoning before each answer and can run out of time on an ordinary computer.

**With a hosted model.** Run `npm run setup` and choose OpenAI, Anthropic, OpenRouter or another compatible service. Your key stays hidden as you type and is saved in a file that Git ignores. The provider may charge you, so set a spending limit first. A run makes at most 128 model calls.

### Connect real systems

Everything here is optional and off by default. The [runtime guide](design/RUNTIME.md) covers setup.

| Connection | What it is for |
| --- | --- |
| Kafka and PostgreSQL | Receive agent events and read final records. Repeated or outdated events cannot overwrite newer ones |
| TrueForge | Check an agent's own session traces, or ask for advice on a failure |
| Any OpenAI-compatible model | Ask for advice, using a summary without account numbers, amounts or IDs |
| MCP | Let another AI assistant read the results through three read-only tools |
| Kubernetes | Watch a deployment and, after a person approves, add one replica. If it never becomes ready, the change is rolled back unless someone has altered the deployment since |

## How reliable is it?

Clean demo data makes any checker look perfect. This test removes, delays and reverses records and adds misleading signals. It then scores OutcomeOps against an answer key it never sees.

| Data quality | Hidden failures caught | Alarms that were real | Correct cause | Wrong cause | Left for a person |
| --- | ---: | ---: | ---: | ---: | ---: |
| Clean | 100.0% | 100.0% | 100.0% | 0.0% | 0.0% |
| Light damage | 99.0% | 96.1% | 92.7% | 0.3% | 7.0% |
| Moderate damage | 94.7% | 85.4% | 79.4% | 1.3% | 19.3% |
| Heavy damage | 87.3% | 65.7% | 60.3% | 2.5% | 37.2% |

Trusting the API response alone catches about 5% of the same failures. When the evidence conflicts, OutcomeOps usually asks for a person instead of guessing. The data is synthetic and I chose the [damage levels](design/BENCHMARKS.md#messy-evidence), so this shows how the checks hold up, not what to expect in production.

**Two real models.** I gave two small, free models the same 48 payment requests. In half of them the pretend bank worked. In the other half it was broken on purpose.

| Out of 48 requests | Qwen3 4B | Llama 3.2 3B |
| --- | ---: | ---: |
| The agent said the payment was done | 43 | 37 |
| It said so, but the ledger disagreed | 19 | 25 |
| The agent sent the wrong amount | 0 | 15 |

- **Llama made its own mistakes.** Asked to pay $2,342.45, it sent $12.42 and reported success.
- **Qwen3 got every amount right and could still be wrong.** In 18 of its 19 false reports, the bank failed. In the other, Qwen3 got no reply, tried again and paid $805.14 twice.
- **OutcomeOps flagged every false report** and verified none of the wrong payments.

I planted the bank faults, so these counts show what the checks catch, not how often agents fail in real use. Each model ran once. See the [full results](design/BENCHMARKS.md#agent-trials).

Run the checks yourself:

```sh
npm test              # automated tests
npm run evaluate      # the reliability table above
npm run benchmark     # replays every fix on 72,000 synthetic operations
```

GitHub also tests the browser interface, MCP tools, Kafka and PostgreSQL on every change.

## Find your way around the code

| Folder | What is inside |
| --- | --- |
| [`docs`](docs) | The dashboard. [`docs/lib`](docs/lib) holds the checking engine, shared by the browser and the server |
| [`lab`](lab) | The pretend bank, the test agent and the trace reader |
| [`runtime`](runtime) | Local storage, monitoring and the optional connections |
| [`integrations`](integrations) | The read-only MCP tools |
| [`examples`](examples) | Sample success rules |
| [`scripts`](scripts) and [`tests`](tests) | Commands and automated tests |
| [`design`](design) | Detailed documentation |

New to the code? Start with [`docs/lib/rules.js`](docs/lib/rules.js), then [`docs/lib/engine.js`](docs/lib/engine.js).

## The product idea for TrueFoundry

TrueFoundry makes TrueForge, which runs AI agents. Its traces show the steps an agent took. My proposal is to show **the verified business outcome next to each trace**, so an engineer can open a run and see what happened in the customer's own system.

I built OutcomeOps independently to explore that idea. The [product proposal](design/PRODUCT_PROPOSAL.md) explains how I would test it with a customer in a read-only pilot.

## Limits and next steps

OutcomeOps is a working prototype, not a production service.

- It has only been tested with synthetic data, not a real company's records.
- It checks one UTC day at a time, so a payment reversed the next day is missed.
- It expects one final record per operation. Split payments and multi-step accounting need more rules.
- A record that matches no agent request is rejected as invalid input, not reported.
- The local server is built for one person on a trusted computer.
- Kubernetes recovery and live billing still need testing on real infrastructure.

The next step is a pilot alongside a team's existing review process, comparing missed failures, false alarms and time to find each cause.

## Learn more

- [Architecture](design/ARCHITECTURE.md): design decisions and safety boundaries
- [Runtime guide](design/RUNTIME.md): connections, agent tests and settings
- [Integration guide](design/INTEGRATIONS.md): data format, success rules, REST API and MCP
- [Test results](design/BENCHMARKS.md): every measurement and its limits

Built by [Rishitha Muddana](https://github.com/rishitha-muddana). The Inter font is used under the [SIL Open Font License](docs/assets/Inter-LICENSE.txt).
