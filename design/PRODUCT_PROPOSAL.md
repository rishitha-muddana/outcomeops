# Make the final business result visible beside the trace

An operations team sees a green API response and tells a customer the transfer succeeded. Fifteen seconds later a downstream processor rejects it. The person who can see the trace and the person who can see the ledger often work in different tools.

## The proposed extension

Let enterprise teams attach a reusable verification rule to a workflow. Show the resulting verdict beside each agent trace, with a link to supporting evidence. Start with a read-only reconciliation job and an explicit pending window.

TrueFoundry describes how [runtime events](https://www.truefoundry.com/blog/trueforge-agent-events-runtime-contract) relate to application-defined outcomes and how [workflow economics](https://www.truefoundry.com/blog/ai-token-costs-workflow-economics) depend on that connection. This independent prototype explores how an integration team could make the connection repeatable. It makes no claim about unpublished product plans and has no required vendor integration.

## First customer pilot

| Decision | Proposal |
| --- | --- |
| User | Payments operations analyst on the incident rotation |
| Source of truth | Read-only, de-identified posting snapshot maintained by the bank |
| Matching rule | One posting for the operation ID with matching destination and amount |
| Delay | Keep an unresolved request pending until the settlement window expires |
| Evidence | Show the receipt, posting state, version and matching signals |
| Next action | Send ambiguous cases for review. Never retry an uncertain payment automatically |

**Questions for discovery.** Which system can declare settlement final? Can the same operation legitimately generate multiple entries? What delay is normal on weekends? Which fields can leave the customer boundary? What does a false alarm cost the reviewer?

**Pilot evaluation.** Start in shadow mode with adjudicated cases. Measure hidden failure recall, unreported successes, false positives after the grace period, median analyst triage time, and total spend per confirmed settlement. Compare against the current review process on the same cases. Agree on acceptable error bounds before testing.

**Why this scope.** A reversible read-only integration lets the customer measure value before considering any automated action. The shipping scenario shows that the rule interface can describe a second workflow. It uses synthetic data, so a second real customer is still the true test.
