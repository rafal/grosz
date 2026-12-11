export const SCHEMA = 1;

export const uid = () =>
  globalThis.crypto?.randomUUID?.() ??
  Date.now().toString(36) + Math.random().toString(36).slice(2, 12);

export const emptyState = () => ({ schema: SCHEMA, txs: {}, cats: {} });

export const PALETTE = [
  '#4caf50', '#ff9800', '#2196f3', '#e91e63', '#9c27b0', '#00bcd4',
  '#ff5722', '#8bc34a', '#3f51b5', '#ffc107', '#795548', '#607d8b',
  '#f44336', '#009688', '#cddc39', '#673ab7',
];

export const DEFAULT_CATS = [
  ['expense', 'Groceries', '🛒'], ['expense', 'Restaurants', '🍽️'],
  ['expense', 'Transport', '🚌'], ['expense', 'Car', '🚗'],
  ['expense', 'Home', '🏠'], ['expense', 'Bills', '🧾'],
  ['expense', 'Health', '💊'], ['expense', 'Shopping', '🛍️'],
  ['expense', 'Entertainment', '🎬'], ['expense', 'Gifts', '🎁'],
  ['expense', 'Travel', '✈️'], ['expense', 'Other', '📦'],
  ['income', 'Salary', '💼'], ['income', 'Other income', '💰'],
];

// Fixed ids and updatedAt 0 so devices that each seed on first run converge instead of duplicating.
export function seedCategories(state) {
  DEFAULT_CATS.forEach(([type, name, icon], i) => {
    const id = `default-${type}-${name.toLowerCase().replace(/\W+/g, '-')}`;
    state.cats[id] = { id, type, name, icon, color: PALETTE[i % PALETTE.length], order: i, updatedAt: 0 };
  });
  return state;
}

// Records are merged per id: the newer updatedAt wins, deletions are tombstones.
// Ties are broken deterministically so two devices always converge on the same result.
function pick(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;
  if (!!a.deleted !== !!b.deleted) return a.deleted ? a : b;
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
}

function mergeMap(x = {}, y = {}) {
  const out = { ...x };
  for (const [id, rec] of Object.entries(y)) out[id] = pick(out[id], rec);
  return out;
}

export function merge(a, b) {
  return {
    schema: SCHEMA,
    txs: mergeMap(a?.txs, b?.txs),
    cats: mergeMap(a?.cats, b?.cats),
  };
}

export function sameData(a, b) {
  const keys = (m) => Object.keys(m).sort();
  for (const k of ['txs', 'cats']) {
    const ka = keys(a[k]);
    const kb = keys(b[k]);
    if (ka.length !== kb.length) return false;
    for (let i = 0; i < ka.length; i++) {
      if (ka[i] !== kb[i]) return false;
      const ra = a[k][ka[i]];
      const rb = b[k][kb[i]];
      if (ra.updatedAt !== rb.updatedAt || !!ra.deleted !== !!rb.deleted) return false;
    }
  }
  return true;
}

export const live = (map) => Object.values(map).filter((r) => !r.deleted);

export function parseAmount(text) {
  const cleaned = String(text).replace(/\s/g, '').replace(/,/g, '.');
  if (!/^[0-9.+]+$/.test(cleaned)) return NaN;
  const parts = cleaned.split('+').filter(Boolean);
  if (!parts.length) return NaN;
  let total = 0;
  for (const p of parts) {
    if (!/^\d*\.?\d{0,2}$/.test(p) || p === '.') return NaN;
    total += Math.round(parseFloat(p) * 100);
  }
  return total;
}

export function formatMinor(minor, symbol = 'zł') {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const frac = abs % 100;
  return `${sign}${whole}${frac ? ',' + String(frac).padStart(2, '0') : ''} ${symbol}`;
}

export const todayISO = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const normNote = (s) => String(s ?? '').trim().replace(/\s+/g, ' ');

export function inPeriod(date, period) {
  if (period.kind === 'all') return true;
  if (period.kind === 'year') return date.startsWith(String(period.year));
  return date.startsWith(`${period.year}-${String(period.month).padStart(2, '0')}`);
}

export function filterTxs(state, { period, type, catId, query } = {}) {
  const q = normNote(query).toLowerCase();
  return live(state.txs)
    .filter((t) => (!period || inPeriod(t.date, period))
      && (!type || t.type === type)
      && (!catId || t.catId === catId)
      && (!q || t.note.toLowerCase().includes(q)))
    .sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
}

export function sumBy(txs, keyFn) {
  const out = new Map();
  for (const t of txs) {
    const k = keyFn(t);
    const cur = out.get(k) ?? { total: 0, count: 0 };
    cur.total += t.amount;
    cur.count += 1;
    out.set(k, cur);
  }
  return out;
}

export function noteSuggestions(state, catId, limit = 8) {
  const counts = new Map();
  for (const t of live(state.txs)) {
    if (t.catId !== catId || !t.note) continue;
    const key = t.note.toLowerCase();
    const cur = counts.get(key) ?? { note: t.note, n: 0, last: '' };
    cur.n += 1;
    if (t.date > cur.last) { cur.last = t.date; cur.note = t.note; }
    counts.set(key, cur);
  }
  return [...counts.values()]
    .sort((a, b) => b.n - a.n || b.last.localeCompare(a.last))
    .slice(0, limit)
    .map((x) => x.note);
}

export function txsToCSV(state) {
  const cats = state.cats;
  const esc = (v) => (/[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const rows = [['date', 'type', 'category', 'amount', 'currency', 'note']];
  for (const t of live(state.txs).sort((a, b) => a.date.localeCompare(b.date))) {
    rows.push([t.date, t.type, cats[t.catId]?.name ?? '', (t.amount / 100).toFixed(2), t.currency, t.note]);
  }
  return rows.map((r) => r.map(esc).join(',')).join('\n');
}
