import {
  emptyState, seedCategories, merge, live, uid, parseAmount, formatMinor, todayISO, normNote,
  filterTxs, sumBy, noteSuggestions, txsToCSV, PALETTE,
} from './model.js';
import { parse1Money, planImport, applyImport } from './import1money.js';
import { makeGitHubRemote, syncOnce } from './sync.js';
import { restyleImported } from './categoryStyle.js';
import { dragAxis, releaseDirection, startsAtEdge } from './gestures.js';
import { limitStatus, debtBalance, debtSplit, findPlan, savedSoFar, projectPlan, daysLater, crossedMilestone, matchesDebt } from './plan.js';
import * as store from './store.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const SETTINGS_KEY = 'grosz.settings';
const settings = Object.assign(
  { currency: 'zł', currencyCode: 'PLN', sync: { owner: 'rafal', repo: 'grosz-data', path: 'grosz.json', token: '' }, lastSync: 0 },
  JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'),
);
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));

let S = emptyState();
const now = new Date();
const ui = {
  tab: 'home',
  type: 'expense',
  home: { kind: 'month', year: now.getFullYear(), month: now.getMonth() + 1 },
  hist: { kind: 'month', year: now.getFullYear(), month: now.getMonth() + 1, type: '', catId: '', query: '', byNote: false },
  stats: { kind: 'month', year: now.getFullYear(), month: now.getMonth() + 1 },
  importPreview: null,
  sync: { state: 'idle', msg: '' },
};

const money = (m) => formatMinor(m, settings.currency);
const approx = (m) => money(Math.round(m / 100) * 100);
const cats = (type) => live(S.cats).filter((c) => !type || c.type === type).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

async function commit() {
  await store.set('state', S);
  scheduleSync();
}

// ---------- periods ----------
function periodOf(p) {
  return p.kind === 'all' ? { kind: 'all' } : p.kind === 'year' ? { kind: 'year', year: p.year } : { kind: 'month', year: p.year, month: p.month };
}
function periodLabel(p) {
  if (p.kind === 'all') return 'All time';
  if (p.kind === 'year') return String(p.year);
  const label = new Date(p.year, p.month - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  return label.charAt(0).toUpperCase() + label.slice(1);
}
function shiftPeriod(p, dir) {
  if (p.kind === 'year') p.year += dir;
  else if (p.kind === 'month') {
    p.month += dir;
    if (p.month < 1) { p.month = 12; p.year--; }
    if (p.month > 12) { p.month = 1; p.year++; }
  }
}
function periodNav(p, key) {
  const arrows = p.kind !== 'all';
  return `<div class="pnav">
    ${arrows ? `<button data-act="prev" data-key="${key}" aria-label="Previous">‹</button>` : '<span></span>'}
    <strong>${esc(periodLabel(p))}</strong>
    ${arrows ? `<button data-act="next" data-key="${key}" aria-label="Next">›</button>` : '<span></span>'}
  </div>`;
}
function kindSeg(p, key, kinds = ['month', 'year', 'all']) {
  return `<div class="seg small">${kinds.map((k) => `<button data-act="kind" data-key="${key}" data-kind="${k}" class="${p.kind === k ? 'on' : ''}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>`;
}
function typeSeg(current, act = 'type') {
  return `<div class="seg">
    <button data-act="${act}" data-type="expense" class="${current === 'expense' ? 'on' : ''}">Expenses</button>
    <button data-act="${act}" data-type="income" class="${current === 'income' ? 'on' : ''}">Income</button>
  </div>`;
}

// ---------- views ----------
function renderHome() {
  const period = periodOf(ui.home);
  const txs = filterTxs(S, { period });
  const byCat = sumBy(txs, (t) => t.catId);
  const exp = txs.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
  const inc = txs.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
  const list = cats(ui.type);
  const plan = findPlan(S);
  let summary = `
      <div><small>Spent</small><b class="neg">${money(exp)}</b></div>
      <div><small>Income</small><b class="pos">${money(inc)}</b></div>
      <div><small>Balance</small><b>${money(inc - exp)}</b></div>`;
  if (plan) {
    const toGoals = txs.filter((t) => plan.goalCatIds.has(t.catId)).reduce((s, t) => s + t.amount, 0);
    const living = exp - toGoals;
    const limitTotal = plan.limits.reduce((s, c) => s + c.limit, 0);
    const goalTarget = monthlyToGoals(plan);
    summary = `
      <div><small>Spent</small><b class="${limitTotal && living > limitTotal ? 'neg over' : 'neg'}">${money(living)}</b>${limitTotal ? `<small class="sub">of ${money(limitTotal)}</small>` : ''}</div>
      <div><small>To goals</small><b class="pos">${money(toGoals)}</b>${goalTarget ? `<small class="sub">of ${money(goalTarget)}</small>` : ''}</div>
      <div><small>Income</small><b class="pos">${money(inc)}</b></div>`;
  }
  return `
    <header class="top">${periodNav(ui.home, 'home')}${syncDot()}</header>
    <section class="summary">${summary}
    </section>
    ${plan ? planCard(plan) : ''}
    ${typeSeg(ui.type)}
    <section class="grid">
      ${list.map((c) => {
        const s = byCat.get(c.id);
        const lim = limitStatus(s?.total ?? 0, c.limit);
        return `<button class="tile" data-act="log" data-id="${c.id}">
          <span class="ic" style="background:${esc(c.color)}">${esc(c.icon)}</span>
          <span class="nm">${esc(c.name)}</span>
          <span class="am ${s ? '' : 'zero'} ${lim?.level === 'over' ? 'neg' : ''}">${s ? money(s.total) : '–'}</span>
          ${lim ? `<span class="lim ${lim.level}"><i style="width:${Math.min(100, lim.ratio * 100)}%"></i></span>` : ''}
        </button>`;
      }).join('')}
      <button class="tile add" data-act="newcat"><span class="ic">＋</span><span class="nm">Add</span><span class="am"></span></button>
    </section>
    <p class="hint">Tap to log. Long-press a category to edit it.</p>`;
}

const monthLabel = (key) => (key ? new Date(+key.slice(0, 4), +key.slice(5, 7) - 1, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : '—');
const pct = (a, b) => (b > 0 ? Math.max(0, Math.min(100, (a / b) * 100)) : 0);

function monthlyToGoals(plan) {
  return (plan.savings?.goal.monthly ?? 0) + (plan.debtCat?.debts.reduce((s, d) => s + d.payment, 0) ?? 0);
}

function planNumbers(plan) {
  const today = todayISO();
  const debts = (plan.debtCat?.debts ?? []).map((d) => ({ ...d, now: debtBalance(S, plan.debtCat, d, today) }));
  const saved = plan.savings ? savedSoFar(S, plan.savings) : 0;
  const target = plan.savings?.goal.target ?? 0;
  const proj = projectPlan({ saved, target, monthly: plan.savings?.goal.monthly ?? 0, debts, today });
  const debtNow = debts.reduce((s, d) => s + d.now, 0);
  const debtStart = debts.reduce((s, d) => s + d.balance, 0);
  return { debts, saved, target, proj, debtNow, debtStart };
}

function planCard(plan) {
  if (!plan.savings && !plan.debtCat) return '';
  const n = planNumbers(plan);
  return `<button class="plancard" data-act="plan">
    ${plan.savings ? `<div class="pc-row"><span>${esc(plan.savings.icon)} ${esc(plan.savings.name)}</span><span>${money(n.saved)} / ${money(n.target)}</span></div>
    <div class="bar"><i style="width:${pct(n.saved, n.target)}%;background:${esc(plan.savings.color)}"></i></div>` : ''}
    ${plan.debtCat ? `<div class="pc-row"><span>${esc(plan.debtCat.icon)} ${n.debtNow > 0 ? `${approx(n.debtNow)} debt left` : 'Debt-free 🎉'}</span><span>${n.debtNow > 0 ? `free ~${monthLabel(n.proj.debtFree)}` : ''}</span></div>
    <div class="bar"><i style="width:${pct(n.debtStart - n.debtNow, n.debtStart)}%;background:var(--pos)"></i></div>` : ''}
  </button>`;
}

function renderPlan() {
  const plan = findPlan(S);
  if (!plan) return `<header class="top"><strong>Plan</strong>${syncDot()}</header><p class="empty">No plan yet.</p>`;
  const n = planNumbers(plan);
  const month = { kind: 'month', year: now.getFullYear(), month: now.getMonth() + 1 };
  const txs = filterTxs(S, { period: month });
  const byCat = sumBy(txs, (t) => t.catId);
  const toGoals = txs.filter((t) => plan.goalCatIds.has(t.catId)).reduce((s, t) => s + t.amount, 0);
  const goalTarget = monthlyToGoals(plan);
  const living = txs.filter((t) => t.type === 'expense' && !plan.goalCatIds.has(t.catId)).reduce((s, t) => s + t.amount, 0);
  const limitTotal = plan.limits.reduce((s, c) => s + c.limit, 0);
  const firstUnpaid = [...n.debts].sort((a, b) => b.rate - a.rate).find((d) => d.now > 0);
  const g = plan.savings?.goal;
  const debtRows = [...n.debts].sort((a, b) => b.rate - a.rate).map((d) => `
      <li>
        <div class="bl"><span><b>${esc(d.name)}</b> <small>${d.rate}%</small> ${d === firstUnpaid && n.saved >= n.target ? '<span class="badge">overpay this</span>' : d === firstUnpaid ? '<span class="badge soft">next to overpay</span>' : ''}</span>
        <span>${d.now > 0 ? `≈ ${approx(d.now)}` : 'paid off 🎉'}</span></div>
        <div class="bar"><i style="width:${pct(d.balance - d.now, d.balance)}%;background:var(--pos)"></i></div>
        <small class="muted">${money(d.payment)}/month · ${d.now > 0 ? `gone ~${monthLabel(n.proj.doneAt[d.id])}` : ''}</small>
      </li>`).join('');
  const limitRows = plan.limits.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((c) => {
    const spent = byCat.get(c.id)?.total ?? 0;
    const st = limitStatus(spent, c.limit);
    return `<li data-act="catedit" data-id="${c.id}">
        <div class="bl"><span><span class="ic xs" style="background:${esc(c.color)}">${esc(c.icon)}</span> ${esc(c.name)}</span>
        <span class="${st.level === 'over' ? 'neg' : ''}">${money(spent)} <small>/ ${money(c.limit)}</small></span></div>
        <div class="lim ${st.level}"><i style="width:${Math.min(100, st.ratio * 100)}%"></i></div>
      </li>`;
  }).join('');
  const field = (id, label, value, extra = '') => `<label>${label}<input id="${id}" inputmode="decimal" value="${esc(value)}" ${extra}></label>`;
  const amt = (m) => String(m / 100).replace('.', ',');
  return `
    <header class="top"><strong>Plan</strong>${syncDot()}</header>
    <section class="summary two">
      <div><small>To goals this month</small><b class="pos">${money(toGoals)}</b>${goalTarget ? `<small class="sub">of ${money(goalTarget)}</small>` : ''}</div>
      <div><small>Spent this month</small><b class="${limitTotal && living > limitTotal ? 'neg over' : 'neg'}">${money(living)}</b>${limitTotal ? `<small class="sub">of ${money(limitTotal)}</small>` : ''}</div>
    </section>
    ${plan.savings ? `<section class="card">
      <h3>${esc(plan.savings.icon)} ${esc(plan.savings.name)}</h3>
      <div class="bl"><span>${money(n.saved)} of ${money(n.target)}</span><span>${n.saved >= n.target ? 'done 🎉' : `ready ~${monthLabel(n.proj.savingsDone)}`}</span></div>
      <div class="bar"><i style="width:${pct(n.saved, n.target)}%;background:${esc(plan.savings.color)}"></i></div>
      <p class="muted">Every amount you log in ${esc(plan.savings.name)} counts here. Money first goes here, then to the debts.</p>
    </section>` : ''}
    ${plan.debtCat ? `<section class="card">
      <h3>${esc(plan.debtCat.icon)} Debts · ${n.debtNow > 0 ? `free ~${monthLabel(n.proj.debtFree)}` : 'none left 🎉'}</h3>
      <ul class="bars">${debtRows}</ul>
      <p class="muted">Log every payment, overpayments too, in ${esc(plan.debtCat.name)} with the loan's name in the note (${n.debts.map((d) => `"${esc(d.name)}"`).join(', ')}). Each month's payments pay that month's interest first, only the rest lowers the debt, so a regular installment lowers it by much less than its amount and an overpayment counts in full. Balances are what's left to repay, estimated, correct them below from your bank app any time.</p>
    </section>` : ''}
    ${limitRows ? `<section class="card"><h3>Limits this month</h3><ul class="bars">${limitRows}</ul><p class="muted">Limits only show where you stand. Long-press a category tile, or tap a row here, to change one.</p></section>` : ''}
    <section class="card">
      <h3>Edit plan</h3>
      ${g ? `<div class="row wrap">
        ${field('p-target', `${esc(plan.savings.name)} target`, amt(g.target))}
        ${field('p-start', 'Saved before Grosz', amt(g.start ?? 0))}
        ${field('p-monthly', 'Extra per month to goals', amt(g.monthly))}
      </div>` : ''}
      ${n.debts.map((d) => `<p><b>${esc(d.name)}</b></p><div class="row wrap">
        ${field(`d-${d.id}-now`, 'Balance today', amt(d.now))}
        ${field(`d-${d.id}-rate`, 'Rate %', String(d.rate).replace('.', ','))}
        ${field(`d-${d.id}-payment`, 'Monthly payment', amt(d.payment))}
        <label>Note keyword<input id="d-${d.id}-match" value="${esc(d.match)}" autocapitalize="none"></label>
      </div>`).join('')}
      <button class="primary" data-act="plan-save">Save plan</button>
    </section>`;
}

function savePlan() {
  const plan = findPlan(S);
  const t = Date.now();
  const today = todayISO();
  const val = (id) => $(`#${id}`)?.value;
  const num = (id, fallback) => { const v = parseAmount(val(id) ?? ''); return Number.isFinite(v) ? v : fallback; };
  if (plan.savings) {
    const g = plan.savings.goal;
    S.cats[plan.savings.id] = { ...plan.savings, goal: { ...g, target: num('p-target', g.target), start: num('p-start', g.start ?? 0), monthly: num('p-monthly', g.monthly) }, updatedAt: t };
  }
  if (plan.debtCat) {
    const debts = plan.debtCat.debts.map((d) => {
      const nowBal = debtBalance(S, plan.debtCat, d, today);
      const entered = num(`d-${d.id}-now`, nowBal);
      const rate = parseFloat(String(val(`d-${d.id}-rate`) ?? d.rate).replace(',', '.'));
      const moved = entered !== nowBal ? { balance: entered, asOf: todayISO(new Date(Date.now() - 864e5)) } : {};
      return { ...d, ...moved, rate: Number.isFinite(rate) ? rate : d.rate, payment: num(`d-${d.id}-payment`, d.payment), match: (val(`d-${d.id}-match`) ?? d.match).trim() };
    });
    S.cats[plan.debtCat.id] = { ...plan.debtCat, debts, updatedAt: t };
  }
}

function renderHistory() {
  const h = ui.hist;
  const catOpts = cats(h.type).map((c) => `<option value="${c.id}" ${c.id === h.catId ? 'selected' : ''}>${esc(c.icon)} ${esc(c.name)}${h.type ? '' : c.type === 'income' ? ' (income)' : ''}</option>`).join('');
  return `
    <header class="top">${periodNav(h, 'hist')}${syncDot()}</header>
    <div class="filters">
      ${kindSeg(h, 'hist')}
      <input type="search" id="q" placeholder="Search note (e.g. biedronka)" value="${esc(h.query)}" enterkeyhint="search">
      <div class="row">
        <select id="ftype"><option value="">All types</option><option value="expense" ${h.type === 'expense' ? 'selected' : ''}>Expenses</option><option value="income" ${h.type === 'income' ? 'selected' : ''}>Income</option></select>
        <select id="fcat"><option value="">All categories</option>${catOpts}</select>
      </div>
    </div>
    <div id="hist-results">${historyResults()}</div>`;
}

function historyResults() {
  const h = ui.hist;
  const txs = filterTxs(S, { period: periodOf(h), type: h.type, catId: h.catId, query: h.query });
  const exp = txs.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
  const inc = txs.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
  let body;
  if (!txs.length) body = '<p class="empty">Nothing here.</p>';
  else if (h.byNote) {
    const groups = [...sumBy(txs, (t) => t.note.toLowerCase()).entries()].sort((a, b) => b[1].total - a[1].total);
    const max = groups[0][1].total || 1;
    const label = new Map(txs.map((t) => [t.note.toLowerCase(), t.note]));
    body = `<ul class="bars">${groups.map(([k, g]) => `
      <li data-act="note" data-note="${esc(label.get(k))}">
        <div class="bl"><span>${esc(label.get(k) || '(no note)')}</span><span>${money(g.total)} <small>×${g.count}</small></span></div>
        <div class="bar"><i style="width:${(g.total / max) * 100}%"></i></div>
      </li>`).join('')}</ul>`;
  } else {
    const days = new Map();
    for (const t of txs.slice(0, 1500)) {
      if (!days.has(t.date)) days.set(t.date, []);
      days.get(t.date).push(t);
    }
    body = [...days.entries()].map(([d, list]) => {
      const net = list.reduce((s, t) => s + (t.type === 'income' ? t.amount : -t.amount), 0);
      return `<div class="day"><div class="dh"><span>${esc(dayLabel(d))}</span><span>${money(net)}</span></div>
        ${list.map(txRow).join('')}</div>`;
    }).join('') + (txs.length > 1500 ? '<p class="empty">Showing newest 1500, narrow the filter to see more.</p>' : '');
  }
  return `
    <section class="summary">
      <div><small>Spent</small><b class="neg">${money(exp)}</b></div>
      <div><small>Income</small><b class="pos">${money(inc)}</b></div>
      <div><small>Count</small><b>${txs.length}</b></div>
    </section>
    <div class="seg small">
      <button data-act="bynote" data-v="0" class="${h.byNote ? '' : 'on'}">List</button>
      <button data-act="bynote" data-v="1" class="${h.byNote ? 'on' : ''}">By note</button>
    </div>
    ${body}`;
}

function dayLabel(d) {
  const today = todayISO();
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (d === today) return 'Today';
  if (d === todayISO(y)) return 'Yesterday';
  const [yy, mm, dd] = d.split('-').map(Number);
  return new Date(yy, mm - 1, dd).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: yy === new Date().getFullYear() ? undefined : 'numeric' });
}

function txRow(t) {
  const c = S.cats[t.catId];
  return `<button class="tx" data-act="edit" data-id="${t.id}">
    <span class="ic sm" style="background:${esc(c?.color ?? '#555')}">${esc(c?.icon ?? '?')}</span>
    <span class="tx-main"><span>${esc(c?.name ?? 'Unknown')}</span><small>${esc(t.note)}</small></span>
    <span class="${t.type === 'income' ? 'pos' : 'neg'}">${t.type === 'income' ? '+' : '−'}${money(t.amount)}</span>
  </button>`;
}

function renderStats() {
  const st = ui.stats;
  const period = periodOf(st);
  const txs = filterTxs(S, { period, type: ui.type });
  const total = txs.reduce((s, t) => s + t.amount, 0);
  const rows = [...sumBy(txs, (t) => t.catId).entries()].sort((a, b) => b[1].total - a[1].total);
  let chart = '';
  if (st.kind === 'year' || st.kind === 'all') {
    const keyFn = st.kind === 'year' ? (t) => t.date.slice(5, 7) : (t) => t.date.slice(0, 4);
    const buckets = sumBy(txs, keyFn);
    const keys = st.kind === 'year'
      ? Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'))
      : [...buckets.keys()].sort();
    const max = Math.max(1, ...[...buckets.values()].map((b) => b.total));
    chart = `<div class="cols">${keys.map((k) => {
      const v = buckets.get(k)?.total ?? 0;
      const lbl = st.kind === 'year' ? new Date(2000, +k - 1, 1).toLocaleDateString(undefined, { month: 'narrow' }) : k.slice(2);
      return `<div class="col" data-act="drill" data-k="${k}" title="${money(v)}"><i style="height:${(v / max) * 100}%"></i><small>${lbl}</small></div>`;
    }).join('')}</div>`;
  }
  return `
    <header class="top">${periodNav(st, 'stats')}${syncDot()}</header>
    ${kindSeg(st, 'stats')}
    ${typeSeg(ui.type)}
    <section class="summary one"><div><small>Total ${ui.type === 'income' ? 'income' : 'spent'}</small><b class="${ui.type === 'income' ? 'pos' : 'neg'}">${money(total)}</b></div></section>
    ${chart}
    <ul class="bars">${rows.map(([id, g]) => {
      const c = S.cats[id];
      return `<li data-act="catdrill" data-id="${id}">
        <div class="bl"><span><span class="ic xs" style="background:${esc(c?.color)}">${esc(c?.icon)}</span> ${esc(c?.name)}</span>
        <span>${money(g.total)} <small>${total ? Math.round((g.total / total) * 100) : 0}%</small></span></div>
        <div class="bar"><i style="width:${total ? (g.total / rows[0][1].total) * 100 : 0}%;background:${esc(c?.color)}"></i></div>
      </li>`;
    }).join('') || '<p class="empty">Nothing here.</p>'}</ul>`;
}

function renderSettings() {
  const s = settings.sync;
  const p = ui.importPreview;
  const count = live(S.txs).length;
  return `
    <header class="top"><strong>Settings</strong>${syncDot()}</header>
    <section class="card">
      <h3>Sync (GitHub, free)</h3>
      <p class="muted">Data is stored as one JSON file in a <b>private</b> GitHub repo. Every device with the same settings stays in sync. Use a fine-grained token limited to that one repo with <i>Contents: read and write</i>.</p>
      <label>Owner<input id="s-owner" value="${esc(s.owner)}" placeholder="github username" autocapitalize="none"></label>
      <label>Private repo<input id="s-repo" value="${esc(s.repo)}" autocapitalize="none"></label>
      <label>Token<input id="s-token" type="password" value="${esc(s.token)}" placeholder="github_pat_…" autocapitalize="none"></label>
      <div class="row"><button class="primary" data-act="sync-save">Save &amp; sync</button><button data-act="sync-now">Sync now</button></div>
      <p class="muted" id="sync-msg">${esc(syncText())}</p>
    </section>
    <section class="card">
      <h3>Import from 1Money</h3>
      <p class="muted">In 1Money export to CSV, then pick the file (1Money may name it 1Money.html, that is fine). Importing the same or a newer export again only adds what is new.</p>
      <input type="file" id="imp-file">
      ${p ? `<div class="preview">
        ${p.error ? `<p class="neg">${esc(p.error)}</p>` : `
        <p><b>${p.rows.length}</b> transactions in file (${esc(p.range)}).<br>
        <b class="pos">${p.plan.toAdd.length} new</b>, ${p.plan.duplicates} already imported${p.transfers ? `, ${p.transfers} transfers skipped` : ''}${p.skipped ? `, ${p.skipped} unreadable rows skipped` : ''}.</p>
        <label>Date format in file <select id="imp-order"><option value="DMY" ${p.dateOrder === 'DMY' ? 'selected' : ''}>day/month/year</option><option value="MDY" ${p.dateOrder === 'MDY' ? 'selected' : ''}>month/day/year</option></select></label>
        ${Object.values(S.txs).some((t) => t.importKey) ? '' : '<p class="muted">First import: built-in categories you never used will be removed.</p>'}
        ${p.plan.newCats.length ? `<p class="muted">New categories: ${p.plan.newCats.map((c) => esc(c.name) + (c.type === 'income' ? ' (income)' : '')).join(', ')}</p>` : ''}
        <p class="muted">Sample: ${p.plan.toAdd.slice(0, 3).map((r) => `${esc(r.date)} ${esc(r.category)} ${money(r.amount)} ${esc(r.note)}`).join(' · ') || '–'}</p>
        <button class="primary" data-act="imp-go" ${p.plan.toAdd.length ? '' : 'disabled'}>Import ${p.plan.toAdd.length}</button>`}
        <button data-act="imp-cancel">Close</button>
      </div>` : ''}
    </section>
    <section class="card">
      <h3>Backup &amp; move devices</h3>
      <p class="muted">${count} transactions on this device. A backup restores by merging, so importing it twice changes nothing.</p>
      <div class="row wrap">
        <button data-act="exp-json">Export backup (JSON)</button>
        <button data-act="exp-csv">Export CSV</button>
        <label class="btn">Restore backup<input type="file" id="bk-file" accept=".json,application/json" hidden></label>
      </div>
    </section>
    <section class="card">
      <h3>Display</h3>
      <div class="row">
        <label>Currency symbol<input id="s-cur" value="${esc(settings.currency)}"></label>
        <label>Currency code<input id="s-code" value="${esc(settings.currencyCode)}" autocapitalize="characters"></label>
      </div>
    </section>
    <p class="muted center">Grosz <span id="app-version"></span> · <a href="https://github.com/rafal/grosz" target="_blank" rel="noopener">source</a></p>`;
}

function syncText() {
  const st = ui.sync;
  if (!syncConfigured()) return 'Sync is off. Data is only on this device.';
  if (st.state === 'running') return 'Syncing…';
  if (st.state === 'error') return `Sync error: ${st.msg}`;
  if (st.state === 'offline') return 'Offline, will sync when back online.';
  return settings.lastSync ? `Last synced ${new Date(settings.lastSync).toLocaleString()}` : 'Not synced yet.';
}
function syncDot() {
  if (!syncConfigured()) return '<span class="dot off" title="Sync off"></span>';
  return `<span class="dot ${ui.sync.state}" title="${esc(syncText())}" data-act="sync-now"></span>`;
}

function render() {
  const v = $('#view');
  const fns = { home: renderHome, history: renderHistory, stats: renderStats, settings: renderSettings, plan: renderPlan };
  v.innerHTML = fns[ui.tab]();
  saveNav();
  if (ui.tab === 'settings' && 'caches' in window) {
    caches.keys().then((keys) => { const el = $('#app-version'); if (el) el.textContent = keys.join(', ').replace('grosz-', ''); });
  }
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === ui.tab));
}

// ---------- back button ----------
// Month changes replace the history entry instead of adding one, so back never steps through months.
const navSnapshot = () => ({ tab: ui.tab, type: ui.type, home: { ...ui.home }, hist: { ...ui.hist }, stats: { ...ui.stats } });
const navDepth = () => history.state?.depth ?? 0;
function saveNav() {
  history.replaceState({ ...navSnapshot(), depth: navDepth(), sheet: !!history.state?.sheet }, '');
}
function pushNav(sheet = false) {
  history.pushState({ ...navSnapshot(), depth: navDepth() + 1, sheet }, '');
}
function restoreNav(state) {
  if (!state?.tab) return false;
  Object.assign(ui, { tab: state.tab, type: state.type, home: { ...state.home }, hist: { ...state.hist }, stats: { ...state.stats } });
  return true;
}

// The close event can arrive late, so closes the app makes itself fix history directly and
// are counted out here. The event still covers closes the browser makes (Escape, Android's back gesture).
let ignoreClose = 0;
function closeSheet(d) {
  if (!d.open) return;
  ignoreClose++;
  d.close();
  if (history.state?.sheet) history.back();
}
function bindBack() {
  for (const d of [$('#entry'), $('#catdlg')]) {
    d.addEventListener('close', () => {
      if (ignoreClose > 0) { ignoreClose--; return; }
      if (history.state?.sheet) history.back();
    });
  }
  window.addEventListener('popstate', (e) => {
    for (const d of [$('#entry'), $('#catdlg')]) {
      if (d.open) { ignoreClose++; d.close(); }
    }
    if (restoreNav(e.state)) render();
  });
}

// ---------- entry sheet ----------
const entry = { mode: 'new', catId: null, txId: null };

function openEntry({ catId, tx }) {
  const dlg = $('#entry');
  entry.mode = tx ? 'edit' : 'new';
  entry.txId = tx?.id ?? null;
  entry.catId = tx?.catId ?? catId;
  const c = S.cats[entry.catId];
  $('#entry-cat').innerHTML = `<span class="ic sm" style="background:${esc(c.color)}">${esc(c.icon)}</span> ${esc(c.name)}`;
  $('#entry-amount').value = tx ? String(tx.amount / 100).replace('.', ',') : '';
  $('#entry-note').value = tx?.note ?? '';
  $('#entry-date').value = tx?.date ?? todayISO();
  $('#entry-cur').textContent = settings.currency;
  $('#entry-delete').hidden = !tx;
  $('#entry-dup').hidden = !tx;
  $('#entry-save').textContent = 'Save';
  const sel = $('#entry-cat-select');
  sel.hidden = !tx;
  if (tx) sel.innerHTML = cats(tx.type).map((x) => `<option value="${x.id}" ${x.id === tx.catId ? 'selected' : ''}>${esc(x.icon)} ${esc(x.name)}</option>`).join('');
  renderChips();
  updateHint();
  dlg.showModal();
  pushNav(true);
  const amt = $('#entry-amount');
  amt.focus();
  amt.select();
}

function renderChips() {
  const q = normNote($('#entry-note').value).toLowerCase();
  const sugg = noteSuggestions(S, entry.catId, 30).filter((n) => !q || (n.toLowerCase().includes(q) && n.toLowerCase() !== q)).slice(0, 8);
  $('#entry-chips').innerHTML = sugg.map((n) => `<button type="button" class="chip">${esc(n)}</button>`).join('');
}

function spentInMonth(catId, date, excludeId) {
  const key = date.slice(0, 7);
  return live(S.txs).filter((t) => t.catId === catId && t.date.startsWith(key) && t.id !== excludeId).reduce((s, t) => s + t.amount, 0);
}

function entryHint() {
  const c = S.cats[entry.catId];
  const plan = findPlan(S);
  if (!c || c.type !== 'expense' || !plan) return '';
  const raw = parseAmount($('#entry-amount').value);
  const amount = raw > 0 ? raw : 0;
  const note = $('#entry-note').value;
  const date = $('#entry-date').value || todayISO();
  if (c.goal) {
    const editing = entry.txId && S.txs[entry.txId].catId === c.id ? S.txs[entry.txId].amount : 0;
    const saved = savedSoFar(S, c) - editing;
    return { cls: 'good', text: `${c.icon} ${money(saved)} → ${money(saved + amount)} of ${money(c.goal.target)}` };
  }
  if (c.debts?.length) {
    const d = c.debts.find((x) => matchesDebt(x, note));
    if (!d) return { cls: '', text: `Put ${c.debts.map((x) => `"${x.name}"`).join(' or ')} in the note to count it toward that loan` };
    const sp = debtSplit(S, c, d, date, amount, entry.txId);
    const split = !amount ? '' : sp.toInterest ? `${approx(sp.toInterest)} interest, ${approx(amount - sp.toInterest)} off the debt · ` : `all ${money(amount)} off the debt · `;
    return { cls: 'good', text: `${d.name}: ${split}≈ ${approx(sp.before)} → ${approx(sp.after)}` };
  }
  const parts = [];
  let cls = '';
  if (c.limit > 0) {
    const left = c.limit - spentInMonth(c.id, date, entry.txId) - amount;
    cls = left < 0 ? 'over' : left < c.limit * 0.2 ? 'near' : '';
    parts.push(left >= 0 ? `${money(left)} left of ${money(c.limit)} this month` : `${money(-left)} over the ${money(c.limit)} limit`);
  }
  const monthly = plan.savings?.goal.monthly ?? 0;
  const days = daysLater(amount, monthly);
  if (amount >= 20000 && days >= 1) parts.push(`≈ ${days} ${days === 1 ? 'day' : 'days'} later debt-free`);
  return parts.length ? { cls, text: parts.join(' · ') } : '';
}

function updateHint() {
  const el = $('#entry-hint');
  const h = entryHint();
  el.hidden = !h;
  if (h) { el.textContent = h.text; el.className = `entry-hint ${h.cls}`; }
}

function afterSaveNote(c, tx, before) {
  const plan = findPlan(S);
  if (!plan || c.type !== 'expense') return '';
  if (c.goal) {
    const m = crossedMilestone(before.saved, savedSoFar(S, c), 500000);
    return m ? ` · 🎉 ${c.name} passed ${money(m)}` : '';
  }
  if (c.debts?.length) {
    const paidOf = (st) => c.debts.reduce((s, d) => s + d.balance - debtBalance(st, c, d, todayISO()), 0);
    const m = crossedMilestone(before.debtPaid, paidOf(S), 1000000);
    return m ? ` · 🎉 ${money(m)} of debt paid off` : '';
  }
  if (c.limit > 0) {
    const left = c.limit - spentInMonth(c.id, tx.date);
    return left >= 0 ? ` · ${money(left)} left` : ` · ${money(-left)} over limit`;
  }
  return '';
}

function planSnapshot(c) {
  if (c.goal) return { saved: savedSoFar(S, c) };
  if (c.debts?.length) return { debtPaid: c.debts.reduce((s, d) => s + d.balance - debtBalance(S, c, d, todayISO()), 0) };
  return {};
}

async function saveEntry() {
  const amount = parseAmount($('#entry-amount').value);
  if (!(amount > 0)) {
    $('#entry-amount').classList.add('bad');
    $('#entry-amount').focus();
    return;
  }
  const note = normNote($('#entry-note').value);
  const date = $('#entry-date').value || todayISO();
  const t = Date.now();
  if (entry.mode === 'new') {
    const c = S.cats[entry.catId];
    const id = uid();
    const before = planSnapshot(c);
    S.txs[id] = { id, type: c.type, catId: c.id, amount, currency: settings.currencyCode, note, date, createdAt: t, updatedAt: t };
    closeSheet($('#entry'));
    toast(`${c.icon} ${money(amount)}${note ? ' · ' + note : ''}${afterSaveNote(c, S.txs[id], before)}`, () => removeTx(id));
  } else {
    const old = S.txs[entry.txId];
    const catId = $('#entry-cat-select').value || old.catId;
    S.txs[old.id] = { ...old, amount, note, date, catId, updatedAt: t };
    closeSheet($('#entry'));
    toast('Updated', () => { S.txs[old.id] = { ...old, updatedAt: Date.now() }; commit(); render(); });
  }
  await commit();
  render();
}

async function removeTx(id) {
  const t = S.txs[id];
  if (!t) return;
  S.txs[id] = { ...t, deleted: true, updatedAt: Date.now() };
  await commit();
  render();
}

function bindEntry() {
  const amt = $('#entry-amount');
  const note = $('#entry-note');
  amt.addEventListener('input', () => amt.classList.remove('bad'));
  amt.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); note.focus(); }
  });
  note.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); saveEntry(); }
  });
  note.addEventListener('input', () => { renderChips(); updateHint(); });
  amt.addEventListener('input', updateHint);
  $('#entry-date').addEventListener('change', updateHint);
  $('#entry-chips').addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    note.value = b.textContent;
    updateHint();
    if (parseAmount(amt.value) > 0) saveEntry();
    else { renderChips(); amt.focus(); }
  });
  $('#entry-form').addEventListener('submit', (e) => { e.preventDefault(); saveEntry(); });
  $('#entry-cancel').addEventListener('click', () => closeSheet($('#entry')));
  $('#entry-delete').addEventListener('click', () => {
    const id = entry.txId;
    const old = S.txs[id];
    closeSheet($('#entry'));
    removeTx(id);
    toast('Deleted', () => { S.txs[id] = { ...old, deleted: false, updatedAt: Date.now() }; commit(); render(); });
  });
  $('#entry-dup').addEventListener('click', () => {
    entry.mode = 'new';
    entry.txId = null;
    $('#entry-delete').hidden = true;
    $('#entry-dup').hidden = true;
    $('#entry-save').textContent = 'Save copy';
    const date = $('#entry-date');
    date.value = todayISO();
    date.focus();
    try { date.showPicker(); } catch { /* the field stays focused, a tap opens it */ }
  });
  $('#entry-cat-select').addEventListener('change', (e) => { entry.catId = e.target.value; renderChips(); updateHint(); });
  for (const id of ['#entry', '#catdlg']) {
    $(id).addEventListener('click', (e) => { if (e.target === e.currentTarget) closeSheet(e.currentTarget); });
  }
}

// ---------- category sheet ----------
const catEdit = { id: null, type: 'expense', color: PALETTE[0] };

function openCat(id) {
  const c = id ? S.cats[id] : null;
  catEdit.id = id;
  catEdit.type = c?.type ?? ui.type;
  catEdit.color = c?.color ?? PALETTE[cats().length % PALETTE.length];
  $('#cat-title').textContent = c ? 'Edit category' : `New ${catEdit.type} category`;
  $('#cat-name').value = c?.name ?? '';
  $('#cat-icon').value = c?.icon ?? '';
  $('#cat-delete').hidden = !c;
  $('#cat-limit-row').hidden = catEdit.type !== 'expense' || !!c?.goal || !!c?.debts?.length;
  $('#cat-limit').value = c?.limit ? String(c.limit / 100).replace('.', ',') : '';
  $('#cat-up').hidden = $('#cat-down').hidden = !c;
  renderColors();
  $('#catdlg').showModal();
  pushNav(true);
  if (!c) $('#cat-name').focus();
}
function renderColors() {
  $('#cat-colors').innerHTML = PALETTE.map((p) => `<button type="button" data-c="${p}" class="${p === catEdit.color ? 'on' : ''}" style="background:${p}" aria-label="${p}"></button>`).join('');
}
function bindCat() {
  $('#cat-colors').addEventListener('click', (e) => {
    const c = e.target.closest('button')?.dataset.c;
    if (c) { catEdit.color = c; renderColors(); }
  });
  $('#cat-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#cat-name').value.trim();
    if (!name) return;
    const icon = $('#cat-icon').value.trim() || name[0].toUpperCase();
    const t = Date.now();
    const limitIn = parseAmount($('#cat-limit').value);
    const limit = $('#cat-limit-row').hidden ? undefined : limitIn > 0 ? limitIn : 0;
    if (catEdit.id) {
      const old = S.cats[catEdit.id];
      S.cats[old.id] = { ...old, name, icon, color: catEdit.color, ...(limit === undefined ? {} : { limit }), updatedAt: t };
    } else {
      const id = uid();
      const order = Math.max(0, ...cats().map((c) => c.order ?? 0)) + 1;
      S.cats[id] = { id, type: catEdit.type, name, icon, color: catEdit.color, order, ...(limit ? { limit } : {}), updatedAt: t };
    }
    closeSheet($('#catdlg'));
    await commit();
    render();
  });
  $('#cat-cancel').addEventListener('click', () => closeSheet($('#catdlg')));
  $('#cat-delete').addEventListener('click', async () => {
    const c = S.cats[catEdit.id];
    const used = live(S.txs).filter((t) => t.catId === c.id).length;
    if (used && !confirm(`"${c.name}" has ${used} transactions. They stay in history but the tile is removed. Delete?`)) return;
    S.cats[c.id] = { ...c, deleted: true, updatedAt: Date.now() };
    closeSheet($('#catdlg'));
    await commit();
    render();
  });
  const move = async (dir) => {
    const list = cats(S.cats[catEdit.id].type);
    const i = list.findIndex((c) => c.id === catEdit.id);
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    const t = Date.now();
    list.forEach((c, k) => { if (c.order !== k) S.cats[c.id] = { ...c, order: k, updatedAt: t }; });
    await commit();
    render();
  };
  $('#cat-up').addEventListener('click', () => move(-1));
  $('#cat-down').addEventListener('click', () => move(1));
}

// ---------- toast ----------
let toastTimer;
function toast(text, undo) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(text)}</span>${undo ? '<button>Undo</button>' : ''}`;
  el.hidden = false;
  if (undo) el.querySelector('button').onclick = () => { el.hidden = true; undo(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 4000);
}

// ---------- sync ----------
const syncConfigured = () => !!(settings.sync.owner && settings.sync.repo && settings.sync.token);
let syncTimer;
let syncing = null;
let dirtyDuringSync = false;

function scheduleSync(delay = 1500) {
  if (!syncConfigured()) return;
  if (syncing) { dirtyDuringSync = true; return; }
  clearTimeout(syncTimer);
  syncTimer = setTimeout(runSync, delay);
}

async function runSync() {
  if (!syncConfigured() || syncing) return syncing;
  if (!navigator.onLine) { ui.sync = { state: 'offline' }; updateSyncUI(); return; }
  ui.sync = { state: 'running' };
  updateSyncUI();
  dirtyDuringSync = false;
  syncing = (async () => {
    try {
      const remote = makeGitHubRemote(settings.sync);
      const { state } = await syncOnce(S, remote);
      S = merge(S, state);
      await store.set('state', S);
      settings.lastSync = Date.now();
      saveSettings();
      ui.sync = { state: 'ok' };
    } catch (e) {
      ui.sync = { state: navigator.onLine ? 'error' : 'offline', msg: e.message.slice(0, 200) };
    } finally {
      syncing = null;
      if (!$('#entry').open && !$('#catdlg').open) render(); else updateSyncUI();
      if (dirtyDuringSync) scheduleSync(300);
    }
  })();
  return syncing;
}

function updateSyncUI() {
  const dot = $('.dot');
  if (dot) dot.outerHTML = syncDot();
  const msg = $('#sync-msg');
  if (msg) msg.textContent = syncText();
}

// ---------- files ----------
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function previewImport(text, dateOrder) {
  try {
    const parsed = parse1Money(text, { dateOrder });
    const dates = parsed.rows.map((r) => r.date).sort();
    ui.importPreview = { text, ...parsed, plan: planImport(S, parsed.rows), range: dates.length ? `${dates[0]} → ${dates[dates.length - 1]}` : 'empty' };
  } catch (e) {
    ui.importPreview = { error: e.message };
  }
  render();
}

// ---------- events ----------
function bindView() {
  const v = $('#view');
  v.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const { act, key } = el.dataset;
    const p = key === 'home' ? ui.home : key === 'hist' ? ui.hist : ui.stats;
    switch (act) {
      case 'log': if (!longPressed) openEntry({ catId: el.dataset.id }); break;
      case 'newcat': openCat(null); break;
      case 'plan': switchTab('plan', { drill: true }); break;
      case 'catedit': openCat(el.dataset.id); break;
      case 'plan-save': savePlan(); await commit(); render(); toast('Plan saved'); break;
      case 'type': ui.type = el.dataset.type; render(); break;
      case 'prev': changePeriod(p, -1); break;
      case 'next': changePeriod(p, 1); break;
      case 'kind': p.kind = el.dataset.kind; render(); break;
      case 'bynote': ui.hist.byNote = el.dataset.v === '1'; render(); break;
      case 'note': ui.hist.query = el.dataset.note; ui.hist.byNote = false; pushNav(); render(); break;
      case 'edit': openEntry({ tx: S.txs[el.dataset.id] }); break;
      case 'catdrill':
        Object.assign(ui.hist, { kind: ui.stats.kind, year: ui.stats.year, month: ui.stats.month, type: ui.type, catId: el.dataset.id, query: '', byNote: true });
        switchTab('history', { drill: true });
        break;
      case 'drill':
        if (ui.stats.kind === 'year') Object.assign(ui.stats, { kind: 'month', month: +el.dataset.k });
        else Object.assign(ui.stats, { kind: 'year', year: +el.dataset.k });
        render();
        break;
      case 'sync-save':
        Object.assign(settings.sync, { owner: $('#s-owner').value.trim(), repo: $('#s-repo').value.trim(), token: $('#s-token').value.trim() });
        saveSettings();
        await runSync();
        break;
      case 'sync-now': await runSync(); break;
      case 'imp-cancel': ui.importPreview = null; render(); break;
      case 'imp-go': {
        const plan = planImport(S, ui.importPreview.rows);
        const firstImport = !Object.values(S.txs).some((t) => t.importKey);
        const res = applyImport(S, plan);
        if (firstImport) {
          const used = new Set(live(S.txs).map((t) => t.catId));
          for (const c of live(S.cats)) {
            if (c.id.startsWith('default-') && !used.has(c.id)) S.cats[c.id] = { ...c, deleted: true, updatedAt: Date.now() };
          }
        }
        ui.importPreview = null;
        await commit();
        render();
        toast(`Imported ${res.added} transactions`);
        break;
      }
      case 'exp-json': download(`grosz-backup-${todayISO()}.json`, JSON.stringify(S), 'application/json'); break;
      case 'exp-csv': download(`grosz-${todayISO()}.csv`, txsToCSV(S), 'text/csv'); break;
      default:
    }
  });
  v.addEventListener('input', (e) => {
    if (e.target.id === 'q') { ui.hist.query = e.target.value; $('#hist-results').innerHTML = historyResults(); }
  });
  v.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.id === 'ftype') { ui.hist.type = t.value; ui.hist.catId = ''; render(); }
    if (t.id === 'fcat') { ui.hist.catId = t.value; render(); }
    if (t.id === 's-cur') { settings.currency = t.value.trim() || 'zł'; saveSettings(); }
    if (t.id === 's-code') { settings.currencyCode = t.value.trim().toUpperCase() || 'PLN'; saveSettings(); }
    if (t.id === 'imp-file' && t.files[0]) previewImport(await t.files[0].text());
    if (t.id === 'imp-order') previewImport(ui.importPreview.text, t.value);
    if (t.id === 'bk-file' && t.files[0]) {
      try {
        const data = JSON.parse(await t.files[0].text());
        if (!data || typeof data.txs !== 'object' || typeof data.cats !== 'object') throw new Error('Not a Grosz backup file');
        const before = live(S.txs).length;
        S = merge(S, data);
        await commit();
        render();
        toast(`Backup merged, ${live(S.txs).length - before} new transactions`);
      } catch (err) { toast(`Restore failed: ${err.message}`); }
    }
  });

  let pressTimer;
  let longPressed = false;
  let pressStart = null;
  v.addEventListener('pointerdown', (e) => {
    const tile = e.target.closest('.tile[data-id]');
    longPressed = false;
    pressStart = { x: e.clientX, y: e.clientY };
    if (!tile) return;
    pressTimer = setTimeout(() => { longPressed = true; navigator.vibrate?.(15); openCat(tile.dataset.id); }, 500);
  });
  v.addEventListener('pointermove', (e) => {
    if (pressStart && Math.hypot(e.clientX - pressStart.x, e.clientY - pressStart.y) > 10) clearTimeout(pressTimer);
  });

  let touchStart = null;
  let axis = null;
  const swipePeriod = () => { const p = { home: ui.home, history: ui.hist, stats: ui.stats }[ui.tab]; return p && p.kind !== 'all' ? p : null; };
  document.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    const ignored = e.target.closest('dialog, #tabs, input, textarea, select');
    touchStart = e.touches.length === 1 && !ignored ? { x: t.clientX, y: t.clientY, t: e.timeStamp } : null;
    axis = null;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!touchStart || axis === 'y' || !swipePeriod() || startsAtEdge(touchStart, window.innerWidth)) return;
    const t = e.touches[0];
    axis ??= dragAxis(touchStart, { x: t.clientX, y: t.clientY });
    if (axis === 'x') dragView(t.clientX - touchStart.x);
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    const t = e.changedTouches[0];
    if (!touchStart || !t) return;
    const dir = releaseDirection(touchStart, { x: t.clientX, y: t.clientY, t: e.timeStamp }, window.innerWidth, axis);
    touchStart = null;
    const p = swipePeriod();
    if (!dir || !p) { if (axis === 'x') settleView(); return; }
    changePeriod(p, dir);
  }, { passive: true });
  document.addEventListener('touchcancel', () => { if (touchStart && axis === 'x') settleView(); touchStart = null; }, { passive: true });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave', 'scroll']) v.addEventListener(ev, () => clearTimeout(pressTimer), true);
  v.addEventListener('contextmenu', (e) => { if (e.target.closest('.tile[data-id]')) e.preventDefault(); });

  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) switchTab(b.dataset.tab);
  });
}

// Tabs other than Categories sit one step above it, so back from any of them returns to Categories.
// ---------- month change motion ----------
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function dragView(dx) {
  if (reduceMotion()) return;
  const v = $('#view');
  v.style.transition = 'none';
  v.style.transform = `translateX(${dx * 0.6}px)`;
  v.style.opacity = String(1 - Math.min(0.5, Math.abs(dx) / 500));
}
function settleView() {
  const v = $('#view');
  if (!v.style.transform) return;
  v.style.transition = 'transform .15s ease-out, opacity .15s ease-out';
  v.style.transform = '';
  v.style.opacity = '';
}
function changePeriod(p, dir) {
  shiftPeriod(p, dir);
  render();
  const v = $('#view');
  v.style.transition = '';
  v.style.transform = '';
  v.style.opacity = '';
  if (!reduceMotion()) v.animate([{ transform: `translateX(${dir * 30}%)`, opacity: 0.2 }, { transform: 'none', opacity: 1 }], { duration: 180, easing: 'ease-out' });
}

function switchTab(tab, { drill = false } = {}) {
  if (tab === 'home' && !drill && navDepth() > 0 && !history.state?.sheet) {
    history.go(-navDepth());
    return;
  }
  const leavingHome = ui.tab === 'home' && tab !== 'home';
  ui.tab = tab;
  if (drill || leavingHome) pushNav();
  render();
  window.scrollTo(0, 0);
}

// ---------- boot ----------
async function boot() {
  bindView();
  bindEntry();
  bindCat();
  bindBack();
  restoreNav(history.state);
  const saved = await store.get('state');
  if (saved) S = merge(emptyState(), saved);
  else seedCategories(S);
  const restyled = restyleImported(S);
  render();
  if (!saved || restyled) commit();
  store.persist();
  if (syncConfigured()) runSync();
  window.addEventListener('online', () => scheduleSync(100));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') scheduleSync(100);
  });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    const hadWorker = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      const busy = $('#entry').open || $('#catdlg').open;
      if (hadWorker && !busy) location.reload();
    });
    navigator.serviceWorker.register('sw.js').then((r) => r.update()).catch(() => {});
  }
}

boot();
