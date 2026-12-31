import { mount } from './lib/operations.js'
let unmount
import { sample, scenarios } from './lib/sample.js'
import { limit } from './lib/contract.js'
import { rulebook, describe, repairs } from './lib/rules.js'
import {
  verify,
  defaults,
  metrics,
  diagnose,
  investigate,
  replay,
  readiness,
  failed,
  discrepancy,
  unreported,
  ruleOf,
  group,
  policy,
} from './lib/engine.js'
import {
  icon,
  num,
  pct,
  money,
  hour,
  time,
  palette,
  dot,
  hourly,
  spark,
  plot,
  ring,
} from './lib/visuals.js'

const $ = (s) => document.querySelector(s)
const main = $('main'),
  panel = $('#panel')
const tabs = {
  overview: ['Overview', 'overview'],
  verify: ['Verification', 'verify'],
  investigate: ['Investigation', 'search'],
  simulate: ['Simulation', 'replay'],
  cost: ['Costs', 'dollar'],
  autonomy: ['Autonomy', 'layers'],
  operations: ['Operations', 'pulse'],
}
const git = 'https://github.com/rishitha-muddana/outcomeops'
let source = 'release',
  snapshot = sample(),
  rules = { ...defaults },
  rows = [],
  m,
  findings,
  tab,
  book = rulebook()
let workflow = 'All workflows',
  filter = 'All outcomes',
  query = '',
  page = 0,
  selected = [],
  coverage = 100,
  result = null
let timer
const btn = (label, action, cl = '') =>
  `<button type="button" class="${cl}" data-do="${action}">${label}</button>`
const link = (label, route) =>
  `<a href="#${route}" class="textlink">${label} ${icon('arrow', 15)}</a>`
const options = (list, active) =>
  list
    .map((k) => `<option ${active === k ? 'selected' : ''}>${k}</option>`)
    .join('')
const select = (id, list, active, label) =>
  `<select aria-label="${label}" id="${id}">${options(list, active)}</select>`
const panelHead = (title, right = '') =>
  `<div class="cardhead"><h2>${title}</h2>${right}</div>`
const badge = (status) =>
  `<span class="badge ${['Verified', 'Candidate', 'Success', 'Accepted'].includes(status) ? 'good' : ['Observe', 'Pending', 'Approval'].includes(status) ? 'wait' : 'bad'}">${status}</span>`
const legend = (color, label) =>
  `<span class="legend">${dot(color)}${label}</span>`
const empty = (text) => `<p class="empty">${text}</p>`
const kg = (title, value, detail) =>
  `<div><small>${title}</small><strong>${value}</strong><small>${detail}</small></div>`
const kpis = (...items) =>
  `<section class="card strip">${items.join('')}</section>`
const table = (titles, body) =>
  `<div class="tablebox"><table><thead><tr>${titles.map((t) => `<th>${t}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`
function toast(text) {
  $('#toast').textContent = text
  clearTimeout(timer)
  timer = setTimeout(() => ($('#toast').textContent = ''), 3500)
}
const canFix = (code) => !!describe(book, code).repair
// "ledger" for a bank, "carrier" for a shipper, neutral when rules are mixed.
function system() {
  const names = new Set(rows.map((r) => ruleOf(r).system))
  return names.size === 1 ? [...names][0] : 'system of record'
}
// An open request inside its waiting time is normal, not something to investigate.
const waiting = (r) => r.status === 'Pending' && diagnose(r) === 'UNKNOWN'
const signalLabel = (r) =>
  r.status === 'Verified'
    ? 'None'
    : waiting(r)
      ? 'Within waiting time'
      : describe(book, diagnose(r)).title
const show = (item, rule) =>
  Object.entries(rule.match).map(([field, type]) =>
    type === 'usd'
      ? money(item[field] / 100)
      : type === 'count'
        ? num(item[field]) + ' ' + field
        : item[field],
  )
function reverseAlert() {
  if (!m.unreported) return ''
  return `<section class="card pad caution" id="reverse"><div><h2>${icon('warn')} ${num(m.unreported)} completed after the agent reported failure</h2><p>The ${system()} shows the work was done. A retry could repeat it, so check the record before trying again.</p></div>${btn('Review these ' + icon('arrow', 15), 'unreported', 'primary')}</section>`
}
function refresh() {
  book = rulebook(snapshot.rules)
  rows = verify(snapshot, rules).filter(
    (r) => workflow === 'All workflows' || r.workflow === workflow,
  )
  m = metrics(rows, rules)
  findings = investigate(rows)
  selected = [findings.find((f) => canFix(f.key))?.key].filter(Boolean)
  result = null
  page = 0
  query = ''
  filter = 'All outcomes'
}
function go(name) {
  if (location.hash === '#' + name) render()
  else location.hash = name
}
function render() {
  unmount?.()
  unmount = null
  const sourceLabel = {
    custom: 'Imported snapshot',
    feed: 'Ingested snapshot',
    archive: 'Saved snapshot',
  }[source]
  observer?.disconnect()
  const route = location.hash.slice(1)
  tab = Object.hasOwn(tabs, route) ? route : 'overview'
  $('#nav').innerHTML = Object.entries(tabs)
    .map(
      ([id, [label, ic]]) =>
        `<a href="#${id}" ${id === tab ? 'aria-current="page"' : ''}>${icon(ic)}${label}</a>`,
    )
    .join('')
  $('#tools').innerHTML =
    `<span class="env">${icon(book.custom.length ? 'layers' : 'bank', 16)} ${book.custom.length ? 'Custom rules' : 'Banking sandbox'}</span><span class="grow"></span>${btn(icon('data') + (sourceLabel ? ' Snapshot' : ' Demo data'), 'data', 'soft')}${btn(icon('help', 19) + '<span class="wide">Guide</span>', 'guide', 'quiet')}<a class="quiet" href="${git}" target="_blank" rel="noopener" aria-label="GitHub repository">${icon('code', 19)}<span class="wide">GitHub</span></a>`
  $('#tools [data-do="guide"]').ariaLabel = 'Guide'
  $('#footnote').textContent =
    (sourceLabel || 'Synthetic data') + ' · No live transactions'
  const headings = {
    operations: [
      'Operations',
      'Review proposed changes, run regression checks and inspect execution history.',
    ],
    overview: [
      'Outcome overview',
      'Compare what the agent reported with what the ' + system() + ' shows.',
    ],
    verify: [
      'Outcome verification',
      'Compare each request with its final record. Open any row for evidence.',
    ],
    investigate: [
      'Incident investigation',
      'Group exceptions by matching operational signals, then inspect individual traces.',
    ],
    simulate: [
      'Change simulation',
      'Rehearse proposed fixes on a copy of the evidence. No transactions are submitted.',
    ],
    cost: [
      'Cost intelligence',
      'Estimate spend per verified outcome, including the cost of investigating exceptions.',
    ],
    autonomy: [
      'Autonomy readiness',
      'Check the evidence for a supervised trial. These recommendations never change permissions.',
    ],
  }
  const [title, sub] = headings[tab]
  document.title = title + ' | OutcomeOps'
  main.innerHTML = `<div class="heading"><div><h1>${title}</h1><p>${sub}</p></div><div class="actions">${tab === 'overview' ? btn(icon('run', 15) + ' Run simulation', 'simulate', 'primary') : btn(icon('download') + ' Export report', 'export')}</div></div>
 <div class="filters"><label class="scenario">${icon('layers', 16)}<select id="scenario" aria-label="Scenario">${Object.entries(
   scenarios,
 )
   .map(
     ([key, value]) =>
       `<option value="${key}" ${key === source ? 'selected' : ''}>${value}</option>`,
   )
   .join(
     '',
   )}${sourceLabel ? `<option value="${source}" selected>${sourceLabel}</option>` : ''}</select></label>
 ${
   !['autonomy', 'operations'].includes(tab)
     ? select(
         'workflow',
         [
           'All workflows',
           ...Object.keys(book.workflows).filter((w) =>
             snapshot.runs.some((r) => r.workflow === w),
           ),
         ],
         workflow,
         'Workflow',
       )
     : ''
 }
 <span class="date">${icon('calendar', 15)}${new Date(snapshot.date + 'T00:00:00Z').toLocaleDateString('en-US', { day: 'numeric', year: 'numeric', month: 'short', timeZone: 'UTC' })} · UTC</span>
 <span class="grow"></span>${btn(icon('filter', 16) + ' Settings', 'settings', 'quiet')}</div>
 ${{ operations: () => '<section id="operations"></section>', overview, verify: verification, investigate: investigation, simulate: simulation, cost: costs, autonomy }[tab]()}`
  if (tab === 'operations') {
    unmount = mount($('#operations'), snapshot, rules, load, source)
  }
  if (tab === 'overview') chart()
  if (tab === 'verify') list()
  if (tab === 'simulate') comparison()
}
function overview() {
  const h = hourly(rows)
  const card = (ic, color, title, value, description, data) =>
    `<article class="card metric" style="--accent:${color}"><div class="metric-title"><span>${icon(ic, 16)}</span>${title}</div><div class="metric-number"><strong>${value}</strong>${spark(data, color)}</div><small>${description}</small></article>`
  const groups = findings.slice(0, 3)
  if (findings.length > 3)
    groups.push({
      key: 'Other',
      count: findings.slice(3).reduce((s, f) => s + f.count, 0),
    })
  return `<section class="metrics">
 ${card(
   'layers',
   '#4678be',
   'Total operations',
   num(m.n),
   num(m.accepted) + ' accepted by API',
   h.map((x) => x.accepted),
 )}
 ${card(
   'pulse',
   '#7367ce',
   'Agent success',
   pct(m.ok, m.n),
   num(m.ok) + ' reported successful',
   h.map((x) => (x.n ? x.ok / x.n : 0)),
 )}
 ${card(
   'verify',
   '#078674',
   'Verified success',
   pct(m.verified, m.n),
   num(m.verified) + ' matched the ' + system(),
   h.map((x) => (x.n ? x.verified / x.n : 0)),
 )}
 ${card(
   'warn',
   '#d66538',
   'Hidden failures',
   num(m.hidden),
   pct(m.hidden, m.ok) + ' of reported successes',
   h.map((x) => x.hidden),
 )}
 </section>
 ${reverseAlert()}
 <div class="split"><section class="card trends">${panelHead('Success over time', '<small>Hourly · 24h</small>')}
 <div class="legendrow">${legend('#7367ce', 'Agent success')}${legend('#088775', 'Verified success')}</div><div tabindex="0" id="plot" aria-label="Success over time. Arrow keys move between hours."></div></section>
 <section class="card drivers">${panelHead('Exception drivers', link('Investigate', 'investigate'))}${ring(groups, m.errors)}
 ${groups.map((g, i) => `<div class="driver">${legend(palette[i], g.key === 'Other' ? 'Other' : describe(book, g.key).title)}<b>${num(g.count)}</b><span>${pct(g.count, m.errors)}</span></div>`).join('') || empty('No exceptions.')}</section></div>
 <section class="card">${panelHead('Recent hidden failures', btn('View all ' + icon('arrow', 15), 'hidden', 'textlink'))}${rowTable(rows.filter(discrepancy).reverse().slice(0, 5))}</section>`
}
let observer
function chart() {
  const el = $('#plot'),
    hours = hourly(rows)
  observer?.disconnect()
  let idx = 10
  function show(i) {
    idx = Math.max(0, Math.min(i, 23))
    const x = 40 + ((el.clientWidth - 58) * idx) / 23,
      v = hours[idx]
    $('#cross').setAttribute('transform', 'translate(' + (x - 40) + ' 0)')
    $('#cross').setAttribute('visibility', 'visible')
    const tip = $('#tip')
    tip.hidden = false
    tip.style.left = Math.max(0, Math.min(el.clientWidth - 180, x + 10)) + 'px'
    tip.innerHTML = `<b>${hour(idx)}:00 UTC · ${v.n} runs</b><br>Agent success &nbsp; ${pct(v.ok, v.n)}<br>Verified &nbsp; ${pct(v.verified, v.n)}`
    el.ariaLabel = tip.innerText
  }
  observer = new ResizeObserver(() => {
    el.innerHTML = plot(
      hours,
      el.clientWidth,
      Object.hasOwn(scenarios, source) && source !== 'control',
    )
  })
  observer.observe(el)
  el.onpointermove = (e) =>
    show(
      Math.round(
        ((e.clientX - el.getBoundingClientRect().left - 40) /
          (el.clientWidth - 58)) *
          23,
      ),
    )
  el.onfocus = () => show(idx)
  el.onkeydown = (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      show(idx + (e.key === 'ArrowLeft' ? -1 : 1))
    }
  }
  el.onblur = el.onpointerleave = () => {
    $('#tip').hidden = true
    $('#cross').setAttribute('visibility', 'hidden')
  }
}
function rowTable(items) {
  if (!items.length) return empty('No operations match this selection.')
  return table(
    [
      'Operation',
      'Time (UTC)',
      'Workflow',
      'Agent',
      'Outcome',
      'Diagnostic signal',
      '',
    ],
    items
      .map(
        (r) =>
          `<tr data-do="row:${r.id}"><td>${btn(r.id, 'row:' + r.id, 'idlink')}</td><td>${time(r.minute)}</td><td>${r.workflow}</td><td>${badge(r.agentOk ? 'Success' : 'Failed')}</td><td>${badge(r.status)}${unreported(r) ? ' ' + badge('Unreported') : ''}</td><td>${signalLabel(r)}</td><td>${icon('chevron', 15)}</td></tr>`,
      )
      .join(''),
  )
}
function verification() {
  return (
    kpis(
      kg('Agent success', num(m.ok), pct(m.ok, m.n) + ' of operations'),
      kg(
        'API accepted',
        num(m.accepted),
        num(m.n - m.accepted) + ' unaccepted',
      ),
      kg('Verified', num(m.verified), num(m.pending) + ' still pending'),
      kg('Exceptions', num(m.errors), num(m.hidden) + ' hidden failures'),
      kg('Unreported', num(m.unreported), 'Done, but reported failed'),
    ) +
    `<section class="card"><div class="toolbar"><input id="search" type="search" aria-label="Search operations" placeholder="Search ID or destination" maxlength="48" value="${query}">${select('filter', ['All outcomes', 'Hidden failures', 'Unreported successes', 'Exceptions', ...new Set(rows.map((r) => r.status))], filter, 'Outcome')}<span class="grow"></span>${btn(icon('download', 16) + ' Export CSV', 'csv', 'quiet')}</div><div id="list"></div></section>` +
    ruleTable()
  )
}
function ruleTable() {
  const used = Object.entries(book.workflows).filter(
    ([name]) =>
      book.custom.includes(name) || rows.some((r) => r.workflow === name),
  )
  return `<section class="card" id="rules">${panelHead('What counts as done', btn('Edit rules', 'rules', 'textlink'))}
 ${table(
   ['Workflow', 'Proof', 'Done when', 'Must match', 'Waits', 'Human approval'],
   used
     .map(
       ([name, w]) =>
         `<tr><td><b>${name}</b></td><td>${w.record}</td><td><code>${w.done.join(', ')}</code></td><td><code>${Object.keys(w.match).join(', ')}</code></td><td>${num(w.grace ?? rules.grace)} min</td><td>${w.approval ? 'Required' : 'Not required'}</td></tr>`,
     )
     .join(''),
 )}</section>`
}
function editRules() {
  modal(
    'Success rules',
    `<form id="ruleform"><p>Name the record that proves completion, the fields that must match and how long to wait. Banking rules are built in. Add your own workflows and signals here. Changes apply to this snapshot only.</p>
 <textarea aria-label="Rules in JSON" spellcheck="false" rows="16"></textarea><div id="ruleerror" role="alert"></div>
 <div class="actions"><button class="primary" type="submit">Apply rules</button></div></form>`,
  )
  const box = $('#ruleform textarea')
  box.value = JSON.stringify(
    snapshot.rules ?? { workflows: {}, signals: {} },
    null,
    2,
  )
  $('#ruleform').onsubmit = (e) => {
    e.preventDefault()
    try {
      const next = { ...snapshot, rules: JSON.parse(box.value) }
      verify(next, rules)
      load(next, 'custom')
      toast('Rules applied')
    } catch (err) {
      $('#ruleerror').textContent =
        err instanceof SyntaxError ? 'Invalid JSON.' : err.message
    }
  }
}
function filtered() {
  return rows
    .filter(
      (r) =>
        (filter === 'All outcomes' ||
          (filter === 'Hidden failures'
            ? discrepancy(r)
            : filter === 'Unreported successes'
              ? unreported(r)
              : filter === 'Exceptions'
                ? failed(r)
                : r.status === filter)) &&
        [
          r.id,
          ...Object.entries(ruleOf(r).match)
            .filter(([, type]) => type === 'id')
            .map(([field]) => r[field]),
        ].some((s) => s.toLowerCase().includes(query.toLowerCase())),
    )
    .reverse()
}
function list() {
  const items = filtered(),
    pages = Math.max(1, Math.ceil(items.length / 12))
  page = Math.min(pages - 1, Math.max(0, page))
  $('#list').innerHTML =
    rowTable(items.slice(page * 12, page * 12 + 12)) +
    `<div class="pager"><small>${num(items.length)} operations</small><span class="grow"></span><button data-do="prev" ${page === 0 ? 'disabled' : ''}>Previous</button>${page + 1} / ${pages}<button data-do="next" ${page === pages - 1 ? 'disabled' : ''}>Next</button></div>`
}
function investigation() {
  const top = findings[0]
  if (!top) return reverseAlert() + empty('No exceptions for this workflow.')
  const leader = rows.find((r) => r.id === top.example)
  const lead = describe(book, top.key)
  return `${reverseAlert()}<section class="card pad spotlight"><div><small>LEADING SIGNAL · ${pct(top.count, m.errors)} OF EXCEPTIONS</small><h2>${lead.title}</h2><p>${lead.check}</p></div>${btn('Inspect ' + leader.id + icon('arrow'), 'row:' + leader.id, 'primary')}</section>
 <section class="card">${panelHead('Probable causes', '<small>Matched by operation ID and outcome</small>')}
 ${table(['Signal', 'Exceptions', 'By version', 'Example', 'Next step'], findings.map((f) => `<tr><td><b>${describe(book, f.key).title}</b><small class="mono">${f.key}</small></td><td>${num(f.count)} · ${pct(f.count, m.errors)}</td><td class="versions">${f.versions.map((v) => v.name + ' (' + v.count + ')').join(', ')}</td><td>${btn(f.example, 'row:' + f.example, 'idlink')}</td><td>${canFix(f.key) ? btn('Test fix ' + icon('arrow', 14), 'fix:' + f.key, 'textlink') : 'Manual review'}</td></tr>`).join(''))}</section>
 <p class="note">Rules match a signal to a compatible outcome. Multiple plausible signals are flagged for review. A match suggests where to look and does not establish causality.</p>`
}
function simulation() {
  return `<div class="dual"><section class="card pad"><h2>Proposed changes</h2><p>Choose which failure patterns to address.</p>
 ${repairs(book)
   .filter((key) => !book.custom.length || findings.some((f) => f.key === key))
   .map((key) => {
     const { name, note: desc } = describe(book, key).repair
     const n = findings.find((f) => f.key === key)?.count || 0
     return `<label class="option"><input type="checkbox" name="fix" value="${key}" ${selected.includes(key) ? 'checked' : ''} ${n ? '' : 'disabled'}><span><b>${name} (${n})</b><small>${desc}</small></span></label>`
   })
   .join('')}
 <label class="slider">Assumed coverage <b id="level">${coverage}%</b><input aria-label="Assumed coverage" type="range" id="coverage" min="0" max="100" step="5" value="${coverage}"></label>
 ${btn(icon('run') + ' Run comparison', 'run', 'primary full')}</section><div><section class="card" aria-live="polite" id="comparison"></section>
 <p class="note">This estimates the effect of selected rules on recorded cases. Coverage selects a stable subset by operation ID. No model is called, review savings are estimates, and pending records stay pending.</p></div></div>`
}
function comparison() {
  const block = $('#comparison')
  if (!result) {
    block.innerHTML =
      panelHead('Simulation results') +
      empty('Select a change and run the comparison to estimate its impact.')
    return
  }
  const b = result.after
  block.innerHTML =
    panelHead('Simulation results', '<small>Offline estimate</small>') +
    `<div class="highlight"><strong>${result.changed.length}</strong> additional verified operations</div>` +
    table(
      ['Metric', 'Observed', 'Simulated'],
      [
        ['Verified success', pct(m.verified, m.n), pct(b.verified, b.n)],
        ['Exceptions', num(m.errors), num(b.errors)],
        ['Pending', m.pending, b.pending],
        ['Hidden failures', num(m.hidden), num(b.hidden)],
        ['Estimated cost', money(m.cost), money(b.cost)],
        ['Cost / verified', money(m.unit, 3), money(b.unit, 3)],
      ]
        .map(
          (line) =>
            '<tr>' + line.map((x) => '<td>' + x + '</td>').join('') + '</tr>',
        )
        .join(''),
    ) +
    `<div class="pad"><small>Sample of changed operations · view original evidence</small><div class="actions">${
      result.changed
        .slice(0, 3)
        .map((id) => btn(id, 'row:' + id, 'idlink'))
        .join('') || 'None'
    }</div></div>`
}
function costs() {
  const buckets = [
    ['Inference', m.inference],
    ['API attempts', m.tools],
    ['Review labor', m.reviews],
  ]
  return (
    kpis(
      kg('Estimated total', money(m.cost), num(m.n) + ' operations'),
      kg('Per operation', money(m.cost / m.n, 3), 'All requests'),
      kg('Per verified outcome', money(m.unit, 3), 'Includes failed attempts'),
    ) +
    `<div class="dual"><section class="card pad"><h2>Cost composition</h2><div class="costbar">${buckets.map(([, v], i) => `<div style="background:${palette[i]};width:${(100 * v) / (m.cost || 1)}%"></div>`).join('')}</div>
 ${buckets.map(([key, v], i) => `<div class="driver">${legend(palette[i], key)}<b>${money(v)}</b><span>${pct(v, m.cost)}</span></div>`).join('')}</section>
 <section class="card pad"><h2>Pricing assumptions</h2><p>${rows.filter((r) => r.providerUsd !== undefined).length} operations use reported provider charges. Other runs use ${money(rules.perMillion)} per million tokens, ${money(rules.request, 4)} per API attempt, and one ${money(rules.review)} manual review per exception or unreported success. Pending records have no review charge.</p>${btn('Edit assumptions', 'settings')}</section></div>
 <section class="card">${panelHead('Workflow economics')}${table(
   ['Workflow', 'Operations', 'Verified', 'Total spend', 'Per verified'],
   [...group(rows, (r) => r.workflow)]
     .map(([name, rs]) => {
       const x = metrics(rs, rules)
       return `<tr><td>${name}</td><td>${x.n}</td><td>${x.verified}</td><td>${money(x.cost)}</td><td>${money(x.unit, 3)}</td></tr>`
     })
     .join(''),
 )}</section>`
  )
}
function autonomy() {
  const decisions = readiness(verify(snapshot, rules), rules)
  return `<section class="card">${panelHead('Workflow review', btn('Edit criteria', 'settings', 'textlink'))}
 ${table(['Workflow', 'Sample size', 'Success', '95% lower bound', 'Recommendation', 'Explanation'], decisions.map((d) => `<tr><td><b>${d.name}</b></td><td>${num(d.n)}</td><td>${pct(d.verified, d.n)}</td><td>${d.n ? pct(d.lower, 1) : 'N/A'}</td><td>${badge(d.mode)}</td><td class="versions">${d.reason}</td></tr>`).join(''))}</section>
 <div class="dual"><section class="card pad"><h2>Evidence threshold</h2><p>At least ${rules.minSamples} runs and a lower confidence bound of ${rules.threshold}%. The Wilson interval accounts for sample size. A short winning streak is weaker evidence than hundreds of verified cases.</p></section>
 <section class="card pad"><h2>Permission boundaries</h2><p>Duplicate, conflicting or mismatched records block promotion, and so does work completed after a reported failure. ${
   Object.entries(book.workflows)
     .filter(([n]) => decisions.some((d) => d.name === n))
     .filter(([, w]) => w.approval)
     .map(([n]) => n)
     .join(' and ') || 'No listed workflow'
 } always requires approval, whatever the score.</p></section></div>`
}
function modal(title, body) {
  panel.innerHTML = `<div class="cardhead"><h2 id="paneltitle">${title}</h2><button data-do="close" aria-label="Close" class="quiet">${icon('close', 20)}</button></div><div class="pad">${body}</div>`
  if (!panel.open) panel.showModal()
  panel.scrollTop = 0
}
function details(id) {
  const r = rows.find((x) => x.id === id)
  const key = diagnose(r),
    rule = ruleOf(r),
    cause = r.status === 'Verified' || waiting(r) ? null : describe(book, key)
  const line = (name, value) =>
    `<div class="evidence"><b>${name}</b><span>${value}</span></div>`
  modal(
    'Operation ' + id,
    `<p>${r.workflow} · ${time(r.minute)} UTC · ${r.version}</p>
 ${line('Instruction', show(r, rule).join(' · '))}
 ${line('Agent report', badge(r.agentOk ? 'Success' : 'Failed'))}
 ${line('API receipt', badge(r.accepted ? 'Accepted' : 'Failed'))}
 ${line(rule.record + ' verdict', badge(r.status) + (unreported(r) ? ' ' + badge('Unreported') : ''))}
 ${unreported(r) ? `<div class="advice caution"><b>Do not retry yet</b><p>The agent reported failure, but the ${rule.system} shows this work was done. Tell the customer what happened before trying again.</p></div>` : ''}
 <h3>Matching records</h3>${r.entries.map((e) => line(e.ref + ' · ' + time(e.minute), [e.status, ...show(e, rule)].join(' · '))).join('') || '<p>No matching record.</p>'}
 <h3>Operational evidence</h3>${r.signals.map((s) => line(s.source + ' · ' + time(s.minute), s.code)).join('') || '<p>No linked signals.</p>'}
 ${line('Usage', num(r.tokens) + ' tokens · ' + r.attempts + ' attempts')}
 ${cause ? `<div class="advice"><b>${cause.title}</b><p>${cause.check}</p></div>` : ''}
 ${canFix(key) && failed(r) ? btn('Simulate fix ' + icon('arrow'), 'fix:' + key, 'primary') : ''}`,
  )
}
function settings() {
  const fields = [
    ['grace', 'Pending window (minutes)', 1440, 1],
    ['perMillion', 'USD per million tokens', 10000, 0.01],
    ['request', 'USD per API attempt', 1000, 0.0001],
    ['review', 'USD per manual review', 10000, 0.01],
    ['minSamples', 'Minimum observations', 10000, 1],
    ['threshold', 'Minimum lower bound (%)', 100, 0.1],
  ]
  modal(
    'Analysis settings',
    `<form id="config">${fields.map(([k, label, max, step]) => `<label class="evidence">${label}<input required type="number" name="${k}" value="${rules[k]}" min="${k === 'minSamples' ? 1 : 0}" max="${max}" step="${step}"></label>`).join('')}<p>Applies to this session and clears prior simulation results.</p><div class="actions">${btn('Restore defaults', 'reset')}<button class="primary" type="submit">Apply settings</button></div></form>`,
  )
  $('#config').onsubmit = (e) => {
    e.preventDefault()
    rules = policy(
      Object.fromEntries(
        [...new FormData(e.target)].map(([k, v]) => [k, Number(v)]),
      ),
    )
    panel.close()
    refresh()
    render()
    toast('Settings applied')
  }
}
function download(name, body, csv = false) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob([csv ? body : JSON.stringify(body, null, 2)], {
      type: csv ? 'text/csv' : 'application/json',
    }),
  )
  a.download = 'outcomeops-' + name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 3000)
}
function simulate() {
  if (!selected.length) {
    toast('Select at least one available change.')
    return
  }
  const updated = replay(rows, selected, coverage)
  result = {
    selected,
    coverage,
    after: metrics(updated, rules),
    changed: updated
      .filter((r, i) => r.status !== rows[i].status)
      .map((r) => r.id),
  }
  if (tab !== 'simulate') return
  comparison()
  toast('Comparison complete')
  if (innerWidth < 800) $('#comparison').scrollIntoView({ block: 'center' })
}
const actions = {
  close: () => panel.close(),
  data: () =>
    modal(
      'Snapshot data',
      `<p>${source === 'custom' || source === 'feed' || source === 'archive' ? 'Loaded snapshot' : scenarios[source] + ' · Synthetic activity'}</p>
 <p>${num(snapshot.runs.length)} runs · ${num(snapshot.ledger.length)} outcome records · ${num(snapshot.signals.length)} signals</p>
 <div class="actions">${btn('Download JSON', 'snapshot')}${btn('Import JSON', 'import', 'primary')}</div>
 <h3>Use your own dataset</h3><p>Download the sample to see the required format. Import a de-identified JSON file up to 8 MiB. It is processed in this tab and discarded on reload. Avoid real customer data.</p>
 <div id="importerror" role="alert"></div>${btn('Export analysis', 'export', 'textlink')}`,
    ),
  snapshot: () => download('snapshot.json', snapshot),
  import: () => $('#upload').click(),
  export: () =>
    download('analysis.json', {
      date: snapshot.date,
      source,
      scope: ['autonomy', 'operations'].includes(tab)
        ? 'All workflows'
        : workflow,
      policy: rules,
      metrics: ['autonomy', 'operations'].includes(tab)
        ? metrics(verify(snapshot, rules), rules)
        : m,
      findings: ['autonomy', 'operations'].includes(tab)
        ? investigate(verify(snapshot, rules))
        : findings,
      readinessAll: readiness(verify(snapshot, rules), rules),
      simulation: ['autonomy', 'operations'].includes(tab) ? null : result,
    }),
  csv: () =>
    download(
      'operations.csv',
      [
        'id,minute,workflow,agent_success,api_accepted,ledger_state,signal,done_but_reported_failed',
        ...filtered().map((r) =>
          [
            r.id,
            r.minute,
            r.workflow,
            r.agentOk,
            r.accepted,
            r.status,
            diagnose(r),
            unreported(r),
          ]
            .map((x) => (String(x).startsWith('-') ? "'" + x : x))
            .join(','),
        ),
      ].join('\r\n'),
      true,
    ),
  guide: () =>
    modal(
      'Explore OutcomeOps',
      `<p>One question drives this sandbox. When an agent reports a result, does the system of record agree?</p><h3>1. Find a hidden failure</h3><p>In Mapping regression, compare both lines after the 10:00 deployment. Open a recent failure and check the API receipt and final ledger entry.</p><h3>2. Rehearse a change</h3><p>Select Simulate fix. Adjust coverage and compare projected outcomes. This is an offline estimate, not a deployment.</p><h3>3. Review the decision</h3><p>Check cost per verified operation and autonomy criteria. Change the scenario to exercise Kafka lag or Kubernetes memory pressure. Try Lost responses to find money that moved after the agent reported failure, or Shipping labels to see different success rules.</p><p>All built-in demo records are synthetic. Operations provides a recovery rehearsal and benchmark. Model calls require a configured local server.</p>${btn('Explore hidden failures', 'hidden', 'primary')}`,
    ),
  settings,
  reset: () => {
    for (const [k, v] of Object.entries(defaults))
      $('#config').elements[k].value = v
  },
  prev: () => {
    page--
    list()
  },
  next: () => {
    page++
    list()
  },
  hidden: () => {
    panel.close()
    filter = 'Hidden failures'
    query = ''
    page = 0
    go('verify')
  },
  unreported: () => {
    panel.close()
    filter = 'Unreported successes'
    query = ''
    page = 0
    go('verify')
  },
  rules: editRules,
  simulate: () => {
    go('simulate')
    if (selected.length) {
      simulate()
    }
  },
  run: simulate,
  row: details,
  fix: (key) => {
    panel.close()
    selected = [key]
    result = null
    go('simulate')
  },
}
document.addEventListener('click', (e) => {
  const control = e.target.closest('[data-do]')
  if (control) {
    const [action, key] = control.dataset.do.split(':')
    actions[action](key)
  }
})
function load(data, name, config) {
  if (config) rules = policy(config)
  snapshot = data
  source = name
  workflow = 'All workflows'
  coverage = 100
  panel.close()
  refresh()
  render()
}
document.addEventListener('change', async (e) => {
  const el = e.target
  if (el.id === 'scenario') load(sample(el.value), el.value)
  if (el.id === 'workflow') {
    workflow = el.value
    refresh()
    render()
  }
  if (el.id === 'filter') {
    filter = el.value
    page = 0
    list()
  }
  if (el.name === 'fix') {
    selected = Array.from(
      document.querySelectorAll('[name="fix"]:checked'),
      (x) => x.value,
    )
    result = null
    comparison()
  }
  if (el.id === 'upload' && el.files[0]) {
    try {
      const f = el.files[0]
      if (f.size > limit) throw Error('Maximum size is 8 MiB.')
      const data = JSON.parse(await f.text())
      verify(data, rules)
      load(data, 'custom')
      toast('Local snapshot loaded')
    } catch (err) {
      const error =
        err instanceof SyntaxError ? 'Invalid JSON file.' : err.message
      if ($('#importerror')) $('#importerror').textContent = error
      else toast(error)
    }
    el.value = ''
  }
})
document.addEventListener('input', (e) => {
  if (e.target.id === 'search') {
    query = e.target.value.replace(/[^a-zA-Z0-9._-]/g, '')
    page = 0
    list()
  }
  if (e.target.id === 'coverage') {
    coverage = Number(e.target.value)
    $('#level').textContent = coverage + '%'
    result = null
    comparison()
  }
})
window.addEventListener('hashchange', () => {
  render()
  window.scrollTo(0, 0)
  $('#nav [aria-current]').scrollIntoView({
    inline: 'nearest',
    block: 'nearest',
  })
})
refresh()
render()
