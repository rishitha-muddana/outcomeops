import { diagnose, metrics, investigate, verify, replay } from './engine.js'
import { describe } from './rules.js'
import { benchmark } from './benchmark.js'
import { evaluate } from './evaluation.js'
import { icon, money, num, pct } from './visuals.js'
const key = document.querySelector('meta[name=outcomeops]')?.content
const esc = (x) =>
  String(x)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const button = (action, label, style = '') =>
  `<button class="${style}" data-task="${esc(action)}">${label}</button>`
const row = (name, value) =>
  `<div class="evidence"><b>${esc(name)}</b><span>${esc(value)}</span></div>`
const detail = (name, value) =>
  `<details><summary>${esc(name)}</summary><pre>${esc(JSON.stringify(value, null, 2))}</pre></details>`
const guide =
  'https://github.com/rishitha-muddana/outcomeops/blob/main/design/RUNTIME.md'
async function api(action, args = {}) {
  const r = await fetch('/api/control', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-OutcomeOps-Session': key,
    },
    body: JSON.stringify({ action, ...args }),
  })
  const res = await r.json()
  if (!r.ok && !(action === 'admission' && res.allowed === false))
    throw Error(res.error)
  return res
}
// The live gate knows its own workflows, which can differ from the open snapshot.
const gates = (status) =>
  status.assessment?.readiness.map((r) => r.name) ?? [
    'Statement',
    'Transfer',
    'Refund',
  ]
const historyKey = 'outcomeops.audit.v2'
let audit = []
try {
  const list = JSON.parse(localStorage.getItem(historyKey))
  if (Array.isArray(list)) audit = list.slice(0, 25)
} catch {}
function record(event) {
  audit.unshift(new Date().toLocaleString() + ' · ' + event)
  audit = audit.slice(0, 25)
  try {
    localStorage.setItem(historyKey, JSON.stringify(audit))
  } catch {}
}

export function mount(root, snapshot, settings, load, source) {
  const rows = verify(snapshot, settings),
    baseline = metrics(rows, settings)
  const { book } = rows[0]
  const finding = investigate(rows).find((f) => describe(book, f.key).repair)
  let busy = false,
    changed = null,
    lastStatus,
    disposed = false
  root.innerHTML = `
 <section class="card pad spotlight"><div><small>${key ? 'LOCAL SERVER · CONNECTIONS BELOW' : 'BROWSER SANDBOX · NO LIVE CONNECTIONS'}</small>
 <h2>${key ? 'Runtime operations' : 'Recovery rehearsal'}</h2>
 <p>${key ? 'Review the selected snapshot or open a monitored dataset. Live scale controls are separate from simulations.' : 'Follow an exception from detection to approval and a verified replay. The original ledger always stays intact.'}</p></div>
 <a href="${guide}" class="textlink" target="_blank" rel="noopener">Runtime guide ${icon('arrow')}</a></section>
 <div id="ops-alert" role="status"></div>
 <div id="live"></div>
 <div class="dual"><section class="card pad"><h2>Recovery proposal</h2>
 <div id="sandbox"></div></section>
 <section class="card pad"><h2>Rehearsal history</h2><p>Up to 25 simulation events in this browser. Only aggregate results are saved.</p><div id="audit"></div></section></div>
 <section class="card pad"><div class="heading compact"><h2>Regression benchmark</h2>${button('bench', 'Run 72,000 cases')}</div><p>Check every repair rule across six synthetic workloads and five repeatable traffic samples. Pending operations, verified outcomes and policy denials must stay unchanged.</p><div id="results"></div></section>
 <section class="card pad"><div class="heading compact"><h2>Messy evidence test</h2>${button('messy', 'Run the test')}</div><p>Remove records, delay them, reverse them later and add misleading signals. Then score the checks against an answer key they never see. The damage rates are assumptions.</p><div id="messy"></div></section>
 <section class="card pad"><small>RECORDED LOCAL TEST · SYNTHETIC TRANSFERS</small>
 <h2>Why a diagnosis needs review</h2>
 <p>In a local TrueForge session, Qwen spotted the error code on 179 rejected transfers. It mistook that code for the field name.</p>
 <details id="recorded-example"><summary>Compare the model response with the ledger rule</summary>
 <p><b>Model response · 1.97 s</b></p>
 <p>“The most likely failure is the missing <code>FIELD_MISSING</code> field. The safe next check is to verify the <code>FIELD_MISSING</code> field is present in the data.”</p>
 <p><b>Reviewer check</b></p><p><code>FIELD_MISSING</code> is the adapter’s error code. The required field is the destination account. Compare the request with the ledger schema before considering a repair.</p>
 <p>The model receives only a summary. The ledger decides the outcome and a person reviews the proposal.</p>
 <a class="textlink" href="${guide.replace('RUNTIME.md', 'BENCHMARKS.md')}#model-comparison" target="_blank" rel="noopener">See the model comparison ${icon('arrow')}</a>
 </details></section>`
  const find = (s) => root.querySelector(s)
  function sandbox(stage = 'initial') {
    const box = find('#sandbox')
    if (!finding) {
      box.innerHTML = '<p>No eligible exception in this snapshot.</p>'
    } else {
      const code = finding.key
      const { check, repair } = describe(book, code)
      box.innerHTML = `<p>${check}</p>${row('Eligible signal', code)}${row('Affected', num(finding.count) + ' operations')}${row('Proposal', repair.name)}
    ${
      stage === 'initial'
        ? button('review', 'Review proposal', 'primary')
        : stage === 'review'
          ? `<p>Apply only to a simulation copy. This does not send or modify any transactions.</p><div class="actions">${button('approve', 'Approve rehearsal', 'primary')}${button('reject', 'Reject')}</div>`
          : row('Verified before', pct(baseline.verified, baseline.n)) +
            row('After replay', pct(changed.verified, changed.n)) +
            row('Remaining exceptions', num(changed.errors)) +
            row(
              'Estimated review savings',
              money(baseline.reviews - changed.reviews),
            ) +
            button('undo', 'Discard replay')
    }`
    }
    find('#audit').innerHTML = audit.length
      ? audit
          .slice(0, 6)
          .map((a) => `<p class="audit">${esc(a)}</p>`)
          .join('') + button('clear', 'Clear history', 'textlink')
      : '<small>Review a proposal to begin.</small>'
  }
  sandbox()
  function displayLive({ flags, status, dates, saved, history, plans }) {
    const d = status.deployment
    find('#live').innerHTML = `<div class="dual">
   <section class="card pad"><h2>Service monitor</h2>
   <p>Refreshes every 10 seconds. ${status.checked ? 'Checked ' + new Date(status.checked).toLocaleTimeString() : ''}</p>
   ${row('Kafka collector', status.kafka)}${row('Unconsumed messages', status.lag ?? 'Unknown')}${row('PostgreSQL', status.postgres)}
   ${row('Kubernetes', status.kubernetes)}${d ? row('Ready replicas', d.ready + ' / ' + d.desired) : ''}
   ${row('Provider billing', status.bill ? status.bill.date + ' · ' + money(status.bill.usd) : status.billing)}
   ${status.warnings?.map((w) => `<p class="warning">${esc(w)}</p>`).join('') || ''}
   ${
     dates.length
       ? '<h3>Ingested days</h3>' +
         dates
           .slice(0, 5)
           .map((x) =>
             button('day:' + x.day, x.day + ' · ' + num(x.n) + ' runs'),
           )
           .join(' ')
       : '<p>No ingested events. Use the runtime guide to connect a source.</p>'
   }
   ${status.assessment ? detail('Most recent automated evaluation', status.assessment) : ''}
   <h3>Admission check</h3><p>Test the gate against current ingested data and default policy. This grants no permissions.</p>
   <div class="actions">${gates(status)
     .map((w) => button('gate:' + w, w))
     .join('')}</div>
   </section>
   <section class="card pad"><h2>Diagnostic agents</h2><p>Send an aggregate, de-identified description of the largest exception group to the configured model. No account numbers or transfer amounts are sent.</p>
   <div class="actions">${flags.model ? button('model', 'Ask model', 'primary') : ''}${flags.trueforge ? button('trueforge', 'Ask TrueForge', 'primary') : ''}${!flags.model && !flags.trueforge ? '<small>No provider configured</small>' : ''}</div>
   ${flags.benchmark ? '<p>Compare two model configurations on six fixed examples. This makes 12 inference calls.</p>' + button('compare', 'Compare models') : ''}
   <h3>Snapshot archive</h3><p>Save a copy of all selected records and settings in local SQLite.</p>${button('save', 'Save snapshot')}
   ${saved
     .slice(0, 4)
     .map(
       (s) =>
         `<div class="evidence"><span>#${s.id} · ${esc(s.date)} · ${s.verified}/${s.total}</span>${button('restore:' + s.id, 'Restore', 'textlink')}</div>`,
     )
     .join('')}
   </section></div>
   ${
     flags.scale
       ? `<section class="card pad"><h2>Live deployment control</h2><p>Scale the configured deployment by one replica. The approved operation rolls back on a readiness timeout if the deployment is still unchanged.</p>${d ? row('Target', d.target) + button('propose', 'Prepare scale request') : ''}
    ${plans.map((p) => `<div class="evidence"><b>${esc(p.plan.target)} · ${p.plan.from} to ${p.plan.to}</b>${p.state === 'proposed' ? button('decision:' + p.id, 'Review live change') : esc(p.state)}</div>`).join('')}</section>`
       : ''
   }
   <section class="card pad ops-history"><h2>Runtime history</h2>${
     history
       .slice(0, 12)
       .map((h) =>
         detail(new Date(h.at).toLocaleString() + ' · ' + h.kind, h.value),
       )
       .join('') || '<p>No activity yet.</p>'
   }</section>`
  }
  function notify(message) {
    find('#ops-alert').innerHTML = message
      ? '<div class="advice">' + message + '</div>'
      : ''
  }
  async function update() {
    const s = await api('status')
    if (disposed || busy) return
    lastStatus = s
    if (!find('#live').contains(document.activeElement)) displayLive(s)
  }
  async function run(task, id) {
    const code = finding?.key
    if (task === 'bench') {
      const result = benchmark(settings)
      find('#results').innerHTML =
        '<div class="tablebox"><table><thead><tr><th>Workload</th><th>Cases</th><th>Hidden failures</th><th>Recovered</th><th>Regressions</th><th>Denials changed</th></tr></thead><tbody>' +
        result
          .map(
            (r) =>
              `<tr><td>${r.label}</td><td>${num(r.n)}</td><td>${num(r.hidden)}</td><td>${num(r.resolved)}</td><td>${r.regressions}</td><td>${r.protectedChanges}</td></tr>`,
          )
          .join('') +
        '</tbody></table></div>'
      return
    }
    if (task === 'messy') {
      find('#messy').innerHTML = '<p>Scoring 72,000 operations four times…</p>'
      await new Promise((r) => setTimeout(r, 30))
      const share = (x) => (x === null ? 'N/A' : pct(x, 1))
      find('#messy').innerHTML =
        '<div class="tablebox"><table><thead><tr><th>Evidence</th><th>Hidden failures caught</th><th>Alarms that were real</th><th>API receipt alone</th><th>Right cause</th><th>Wrong cause</th><th>Sent to a person</th></tr></thead><tbody>' +
        evaluate(settings)
          .map(
            (r) =>
              `<tr><td>${r.label}</td><td>${share(r.hidden.caught)}</td><td>${share(r.hidden.precision)}</td><td>${share(r.receipt.caught)}</td><td>${share(r.cause.correctRate)}</td><td>${share(r.cause.wrongRate)}</td><td>${share(r.cause.abstainRate)}</td></tr>`,
          )
          .join('') +
        '</tbody></table></div>'
      return
    }
    if (task === 'review') {
      record('Proposed ' + code + ' · ' + finding.count + ' matching cases')
      return sandbox('review')
    }
    if (task === 'approve') {
      const updated = replay(rows, [code])
      const regression = updated.some(
        (r, i) =>
          r.status !== rows[i].status &&
          (diagnose(rows[i]) !== code || r.status !== 'Verified'),
      )
      if (regression) {
        record('Reverted after verification failed')
        return sandbox()
      }
      changed = metrics(updated, settings)
      record(
        'Approved ' +
          code +
          ' · ' +
          (changed.verified - baseline.verified) +
          ' recovered in replay',
      )
      return sandbox('done')
    }
    if (task === 'undo' || task === 'reject') {
      record(task === 'undo' ? 'Reverted rehearsal' : 'Rejected ' + code)
      return sandbox()
    }
    if (task === 'clear') {
      audit = []
      try {
        localStorage.removeItem(historyKey)
      } catch {}
      find('#audit').textContent = 'History cleared.'
      return
    }
    if (!key) return
    if (task === 'gate') {
      const verdict = await api('admission', { workflow: id })
      return notify(
        esc(id) +
          ' · ' +
          (verdict.allowed ? 'Eligible' : 'Blocked') +
          ' · ' +
          esc(verdict.reason),
      )
    }
    if (task === 'save') {
      const response = await api('save', { snapshot, settings })
      return notify('Saved snapshot #' + response.id)
    }
    if (task === 'day' || task === 'restore') {
      const response = await api(task === 'day' ? 'open' : 'restore', {
        date: id,
        id: Number(id),
      })
      if (!disposed && response.snapshot)
        load(
          response.snapshot,
          task === 'day' ? 'feed' : 'archive',
          response.settings,
        )
      return
    }
    if (task === 'model' || task === 'trueforge') {
      notify('Investigating the selected snapshot…')
      const res = await api('diagnose', {
        provider: task,
        snapshot,
        settings,
        useTelemetry: source === 'feed',
      })
      return notify(
        `<b>${esc(res.provider)} · ${esc(res.model)} · ${res.ms} ms</b><p>${esc(res.text)}</p><p>Rule check · ${esc(res.reference)}</p><small>${res.citesSignal ? 'Signal code cited.' : 'Signal code not cited. Review the answer.'} Advisory only.</small>`,
      )
    }
    if (task === 'compare') {
      notify('Running the fixed model comparison…')
      const res = await api('benchmark')
      return notify(
        res.results
          .map((r) =>
            detail(
              r.name + ' · ' + r.correct + '/6 correct · ' + r.ms + ' ms',
              r.trials,
            ),
          )
          .join(''),
      )
    }
    if (task === 'propose') {
      await api('propose')
      return notify('Proposal saved. Review it within five minutes.')
    }
    if (task === 'decision') {
      const plan = lastStatus.plans.find((p) => p.id === id).plan
      const confirmation = prompt(
        'LIVE ' +
          plan.target +
          ' · ' +
          plan.from +
          ' → ' +
          plan.to +
          ' replicas. Type SCALE ' +
          plan.to +
          ' to execute, or REJECT to deny.',
      )
      if (confirmation === null) return
      notify('Checking approval and deployment state…')
      const res = await api('decide', { id, confirmation })
      notify('Deployment decision · ' + esc(res.state))
    }
  }
  root.onclick = async (e) => {
    const btn = e.target.closest('[data-task]')
    if (!btn || busy) return
    busy = true
    btn.disabled = true
    try {
      await run(...btn.dataset.task.split(':'))
    } catch (e) {
      notify(esc(e.message))
    } finally {
      busy = false
      btn.disabled = false
      if (key && !disposed) {
        btn.blur()
        update().catch(() => notify('Local runtime unavailable.'))
      }
    }
  }
  let timer
  if (key) {
    const tick = () =>
      update().catch(() => notify('Local runtime unavailable.'))
    tick()
    timer = setInterval(tick, 10000)
  }
  return () => {
    disposed = true
    clearInterval(timer)
  }
}
