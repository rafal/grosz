import { live } from './model.js';

// Plan data lives on category records (limit, goal, debts) rather than in a new top-level
// collection, because older app versions merge only txs and cats and would drop anything else.

export const NEAR_LIMIT = 0.8;

export function limitStatus(spent, limit) {
  if (!(limit > 0)) return null;
  const ratio = spent / limit;
  return { left: limit - spent, ratio, level: ratio > 1 ? 'over' : ratio >= NEAR_LIMIT ? 'near' : 'ok' };
}

const monthKey = (iso) => iso.slice(0, 7);
function nextMonth(key) {
  let [y, m] = key.split('-').map(Number);
  m++;
  if (m > 12) { m = 1; y++; }
  return `${y}-${String(m).padStart(2, '0')}`;
}

export const matchesDebt = (debt, note) => !!debt.match && String(note ?? '').toLowerCase().includes(debt.match.toLowerCase());

export function debtPayments(state, cat, debt) {
  return live(state.txs).filter((t) => t.catId === cat.id && t.date > debt.asOf && matchesDebt(debt, t.note));
}

// Like an annuity installment: a month's payments first cover that month's interest on the
// remaining principal, and only the rest lowers the principal. Balances are principal only.
export function debtSplit(state, cat, debt, today, amount = 0, excludeId = null) {
  const paid = new Map();
  for (const t of debtPayments(state, cat, debt)) {
    if (t.date > today || t.id === excludeId) continue;
    paid.set(monthKey(t.date), (paid.get(monthKey(t.date)) ?? 0) + t.amount);
  }
  const current = monthKey(today);
  let principal = debt.balance;
  for (const k of [...paid.keys()].filter((k) => k < current).sort()) {
    principal = Math.max(0, principal - Math.max(0, paid.get(k) - principal * debt.rate / 1200));
  }
  const interest = principal * debt.rate / 1200;
  const already = paid.get(current) ?? 0;
  const before = Math.max(0, principal - Math.max(0, already - interest));
  const after = Math.max(0, principal - Math.max(0, already + amount - interest));
  const toInterest = Math.min(amount, Math.max(0, interest - already));
  return { before: Math.round(before), after: Math.round(after), toInterest: Math.round(toInterest), toPrincipal: Math.round(before - after) };
}

export const debtBalance = (state, cat, debt, today) => debtSplit(state, cat, debt, today).before;

export function findPlan(state) {
  const all = live(state.cats);
  const savings = all.find((c) => c.goal);
  const debtCat = all.find((c) => c.debts?.length);
  const limits = all.filter((c) => c.limit > 0);
  if (!savings && !debtCat && !limits.length) return null;
  return { savings, debtCat, limits, goalCatIds: new Set([savings?.id, debtCat?.id].filter(Boolean)) };
}

export function savedSoFar(state, savings) {
  return (savings.goal.start ?? 0) + live(state.txs).filter((t) => t.catId === savings.id).reduce((s, t) => s + t.amount, 0);
}

// Months are counted from the month after `today`: savings first, then debts by highest rate,
// each paid-off debt's regular payment rolling into the next one.
export function projectPlan({ saved, target, monthly, debts, today, maxMonths = 240 }) {
  const ds = debts.map((d) => ({ ...d, left: d.now })).sort((a, b) => b.rate - a.rate);
  let s = saved;
  let key = monthKey(today);
  let savingsDone = s >= target ? key : null;
  const doneAt = {};
  for (const d of ds) if (d.left <= 0) doneAt[d.id] = key;
  for (let i = 0; i < maxMonths && (s < target || ds.some((d) => d.left > 0)); i++) {
    key = nextMonth(key);
    let pool = monthly;
    for (const d of ds) {
      if (d.left <= 0) { pool += d.payment; continue; }
      d.left += d.left * d.rate / 1200;
      const p = Math.min(d.left, d.payment);
      d.left -= p;
      pool += d.payment - p;
    }
    if (s < target) {
      const put = Math.min(pool, target - s);
      s += put;
      pool -= put;
      if (s >= target) savingsDone = key;
    }
    for (const d of ds) {
      if (d.left > 0 && pool > 0) { const p = Math.min(pool, d.left); d.left -= p; pool -= p; }
      if (d.left <= 0.5 && !doneAt[d.id]) { d.left = 0; doneAt[d.id] = key; }
    }
  }
  const debtFree = ds.every((d) => doneAt[d.id]) ? ds.map((d) => doneAt[d.id]).sort().at(-1) : null;
  return { savingsDone, doneAt, debtFree };
}

export function daysLater(amount, monthly) {
  if (!(monthly > 0)) return 0;
  return Math.round(amount / (monthly / 30.4));
}

export function crossedMilestone(before, after, step) {
  if (!(step > 0) || after <= before) return null;
  const m = Math.floor(after / step) * step;
  return m > before && m > 0 ? m : null;
}

export function limitsUsage(txs, plan) {
  const ids = new Set(plan.limits.map((c) => c.id));
  return {
    spent: txs.filter((t) => t.type === 'expense' && ids.has(t.catId)).reduce((s, t) => s + t.amount, 0),
    total: plan.limits.reduce((s, c) => s + c.limit, 0),
  };
}
