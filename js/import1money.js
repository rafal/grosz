import { uid, live, normNote, PALETTE } from './model.js';
import { styleFor } from './categoryStyle.js';

export function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const firstLine = text.slice(0, text.indexOf('\n') >>> 0);
  const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export function parseNumber(s) {
  let v = String(s ?? '').replace(/[\s ']/g, '').replace(/[^\d.,-]/g, '');
  if (!v) return NaN;
  const lastComma = v.lastIndexOf(',');
  const lastDot = v.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) {
    const dec = lastComma > lastDot ? ',' : '.';
    v = v.split(dec === ',' ? '.' : ',').join('').replace(',', '.');
  } else if (lastComma > -1) {
    v = /,\d{1,2}$/.test(v) && v.split(',').length === 2 ? v.replace(',', '.') : v.replace(/,/g, '');
  } else if (lastDot > -1 && v.split('.').length > 2) {
    v = v.replace(/\./g, '');
  }
  const n = parseFloat(v);
  return Number.isFinite(n) ? Math.round(Math.abs(n) * 100) : NaN;
}

const DATE_RE = /^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})/;

function splitDate(s) {
  const m = String(s ?? '').trim().match(DATE_RE);
  return m ? [m[1], m[2], m[3]] : null;
}

// Slash dates are ambiguous (11/12/2026). The whole file decides: any first part above 12
// means day-first, any second part above 12 means month-first, otherwise day-first (PL locale).
export function detectDateOrder(values) {
  let dayFirst = false;
  let monthFirst = false;
  for (const v of values) {
    const p = splitDate(v);
    if (!p || p[0].length === 4) continue;
    if (+p[0] > 12) dayFirst = true;
    if (+p[1] > 12) monthFirst = true;
  }
  return monthFirst && !dayFirst ? 'MDY' : 'DMY';
}

export function parseDate(s, order = 'DMY') {
  const p = splitDate(s);
  if (!p) return null;
  let y; let m; let d;
  if (p[0].length === 4) [y, m, d] = p;
  else if (order === 'MDY') [m, d, y] = p;
  else [d, m, y] = p;
  y = +y; m = +m; d = +d;
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const norm = (s) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, ' ');

// 1Money localises its headers (DATA, TYP, Z KONTA, NA KONTO/DO KATEGORII, KWOTA...) but keeps the
// column order, so any header not recognised by name falls back to its fixed position.
const POSITION = { date: 0, type: 1, from: 2, to: 3, amount: 4, currency: 5, notes: 9 };
const NAMES = {
  date: ['DATE', 'DATA', 'DATUM', 'FECHA', 'ДАТА'],
  type: ['TYPE', 'TYP', 'TIPO', 'ТИП'],
  from: ['FROM ACCOUNT', 'FROM', 'Z KONTA'],
  to: ['TO ACCOUNT / TO CATEGORY', 'TO ACCOUNT/TO CATEGORY', 'NA KONTO/DO KATEGORII', 'NA KONTO / DO KATEGORII', 'TO CATEGORY', 'TO', 'CATEGORY'],
  amount: ['AMOUNT', 'KWOTA', 'BETRAG', 'IMPORTE', 'СУММА'],
  currency: ['CURRENCY', 'WALUTA', 'WÄHRUNG', 'MONEDA', 'ВАЛЮТА'],
  notes: ['NOTES', 'NOTE', 'NOTATKI', 'NOTIZEN', 'NOTAS', 'ЗАМЕТКИ', 'COMMENT'],
};

function findColumns(header) {
  const h = header.map(norm);
  const out = {};
  for (const [key, names] of Object.entries(NAMES)) {
    const i = h.findIndex((x) => names.includes(x));
    out[key] = i >= 0 ? i : POSITION[key];
  }
  return out;
}

function isHeader(row, next) {
  const h = row.map(norm);
  const named = NAMES.date.includes(h[0]) && NAMES.type.includes(h[1]);
  return named || (row.length >= 8 && !splitDate(row[0]) && !!splitDate(next?.[0]));
}

const TYPE_MAP = {
  EXPENSE: 'expense', EXPENSES: 'expense', WYDATEK: 'expense', WYDATKI: 'expense', AUSGABE: 'expense', GASTO: 'expense', РАСХОД: 'expense',
  INCOME: 'income', PRZYCHÓD: 'income', PRZYCHOD: 'income', DOCHÓD: 'income', DOCHOD: 'income', EINNAHME: 'income', INGRESO: 'income', ДОХОД: 'income',
  TRANSFER: 'transfer', PRZELEW: 'transfer', TRANSFERENCIA: 'transfer', ÜBERWEISUNG: 'transfer', ПЕРЕВОД: 'transfer',
};
const BALANCE_HEADERS = ['BALANCE', 'SALDO', 'KONTOSTAND', 'БАЛАНС'];

export function parse1Money(text, { dateOrder } = {}) {
  const all = parseCSV(text);
  const headerIdx = all.findIndex((r, i) => isHeader(r, all[i + 1]));
  if (headerIdx < 0) throw new Error('This does not look like a 1Money export (no header row followed by dated rows).');
  const col = findColumns(all[headerIdx]);
  const body = all.slice(headerIdx + 1);
  const order = dateOrder ?? detectDateOrder(body.map((r) => r[col.date]));

  const raw = [];
  const accounts = new Set();
  let skipped = 0;
  let transfers = 0;
  let inAccountTable = false;
  for (const r of body) {
    if (BALANCE_HEADERS.includes(norm(r[1]))) { inAccountTable = true; continue; }
    if (inAccountTable) { if (r[0]?.trim()) accounts.add(r[0].trim()); continue; }
    const type = TYPE_MAP[norm(r[col.type])];
    const date = parseDate(r[col.date], order);
    const amount = parseNumber(r[col.amount]);
    if (type === 'transfer') { transfers++; continue; }
    if (!type || !date || !Number.isFinite(amount)) {
      if (r.some((c) => c.trim())) skipped++;
      continue;
    }
    raw.push({ type, date, amount, from: (r[col.from] ?? '').trim(), to: (r[col.to] ?? '').trim(),
      currency: (r[col.currency] ?? '').trim() || 'PLN', note: normNote(r[col.notes]) });
  }

  // Real exports put the category in TO for income too (Santander -> Gifts). Swap only when TO is
  // provably an account, learned from the trailing balance table and from expense rows.
  for (const x of raw) if (x.type === 'expense') accounts.add(x.from);
  const rows = raw.map(({ from, to, ...x }) => {
    const category = x.type === 'income' && accounts.has(to) && !accounts.has(from) ? from : to;
    return { ...x, category: category || 'Other' };
  });
  return { rows, skipped, transfers, dateOrder: order };
}

export const importKey = (r) =>
  [r.date, r.type, r.category.toLowerCase(), r.amount, r.currency.toUpperCase(), r.note.toLowerCase()].join('|');

// Duplicates are counted, not just detected: if the export holds the same key 3 times and
// 2 are already imported (deleted ones included, so deletions stick), exactly 1 is added.
export function planImport(state, rows) {
  const have = new Map();
  for (const t of Object.values(state.txs)) {
    if (t.importKey) have.set(t.importKey, (have.get(t.importKey) ?? 0) + 1);
  }
  const seen = new Map();
  const toAdd = [];
  let duplicates = 0;
  for (const r of rows) {
    const key = importKey(r);
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    if (n <= (have.get(key) ?? 0)) duplicates++;
    else toAdd.push({ ...r, key });
  }
  const newCats = [...new Set(toAdd
    .filter((r) => !findCat(state, r.type, r.category))
    .map((r) => `${r.type}:${r.category}`))]
    .map((s) => ({ type: s.slice(0, s.indexOf(':')), name: s.slice(s.indexOf(':') + 1) }));
  return { toAdd, duplicates, newCats };
}

function findCat(state, type, name) {
  const n = name.toLowerCase();
  return live(state.cats).find((c) => c.type === type
    && (c.name.toLowerCase() === n || (c.aliases ?? []).some((a) => a.toLowerCase() === n)));
}

export function applyImport(state, plan, now = Date.now()) {
  let order = live(state.cats).reduce((m, c) => Math.max(m, c.order ?? 0), 0);
  for (const { type, name } of plan.newCats) {
    if (findCat(state, type, name)) continue;
    const id = uid();
    order++;
    const style = styleFor(name, type) ?? { icon: name.slice(0, 1).toUpperCase(), color: PALETTE[order % PALETTE.length] };
    state.cats[id] = { id, type, name, ...style, order, aliases: [name], updatedAt: now };
  }
  const catIds = new Set();
  for (const r of plan.toAdd) {
    const cat = findCat(state, r.type, r.category);
    if (!cat.aliases?.some((a) => a.toLowerCase() === r.category.toLowerCase())) {
      state.cats[cat.id] = { ...cat, aliases: [...(cat.aliases ?? []), r.category], updatedAt: now };
    }
    catIds.add(cat.id);
    const id = uid();
    state.txs[id] = { id, type: r.type, catId: cat.id, amount: r.amount, currency: r.currency, note: r.note,
      date: r.date, createdAt: now, updatedAt: now, importKey: r.key };
  }
  return { added: plan.toAdd.length, categories: catIds.size };
}
