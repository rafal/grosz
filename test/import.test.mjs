import test from 'node:test';
import assert from 'node:assert/strict';
import { parse1Money, planImport, applyImport, parseNumber, detectDateOrder } from '../js/import1money.js';
import { emptyState, seedCategories, live, parseAmount } from '../js/model.js';
import { styleFor, restyleImported } from '../js/categoryStyle.js';

const HEADER = 'DATE,TYPE,FROM ACCOUNT,TO ACCOUNT / TO CATEGORY,AMOUNT,CURRENCY,AMOUNT 2,CURRENCY 2,TAGS,NOTES';
const NOV = [
  HEADER,
  '01.11.2026,Expense,Karta,Groceries,"50,00",PLN,"50,00",PLN,,biedronka',
  '01.11.2026,Expense,Karta,Groceries,"50,00",PLN,"50,00",PLN,,biedronka',
  '02.11.2026,Expense,Karta,Restaurants,"12,50",PLN,"12,50",PLN,,"kawa, mała"',
  '10.11.2026,Income,Karta,Salary,"8 000,00",PLN,"8 000,00",PLN,,',
  '15.11.2026,Transfer,Karta,Gotówka,"100,00",PLN,"100,00",PLN,,',
].join('\n');
const DEC = NOV + '\n' + [
  '01.11.2026,Expense,Karta,Groceries,"50,00",PLN,"50,00",PLN,,biedronka',
  '03.12.2026,Expense,Karta,Groceries,"23,10",PLN,"23,10",PLN,,lidl',
].join('\n');

function importText(state, text) {
  const { rows } = parse1Money(text);
  const plan = planImport(state, rows);
  applyImport(state, plan);
  return plan;
}

test('parses 1Money rows, skips transfers, reads income category from the to side', () => {
  const p = parse1Money(NOV);
  assert.equal(p.rows.length, 4);
  assert.equal(p.transfers, 1);
  assert.deepEqual(p.rows[2], { type: 'expense', date: '2026-11-02', amount: 1250, currency: 'PLN', note: 'kawa, mała', category: 'Restaurants' });
  assert.equal(p.rows[3].category, 'Salary');
  assert.equal(p.rows[3].amount, 800000);
});

test('re-importing the same export adds nothing', () => {
  const s = emptyState();
  assert.equal(importText(s, NOV).toAdd.length, 4);
  const again = importText(s, NOV);
  assert.equal(again.toAdd.length, 0);
  assert.equal(again.duplicates, 4);
  assert.equal(live(s.txs).length, 4);
});

test('a newer export adds only new rows, including a third identical purchase', () => {
  const s = emptyState();
  importText(s, NOV);
  const plan = importText(s, DEC);
  assert.equal(plan.toAdd.length, 2);
  assert.equal(live(s.txs).filter((t) => t.note === 'biedronka').length, 3);
  assert.equal(importText(s, DEC).toAdd.length, 0);
});

test('an imported transaction deleted in the app does not come back', () => {
  const s = emptyState();
  importText(s, NOV);
  const t = live(s.txs).find((x) => x.note === 'kawa, mała');
  s.txs[t.id] = { ...t, deleted: true, updatedAt: Date.now() };
  assert.equal(importText(s, NOV).toAdd.length, 0);
  assert.equal(live(s.txs).length, 3);
});

test('a category renamed in the app keeps receiving its 1Money rows', () => {
  const s = emptyState();
  importText(s, NOV);
  const g = live(s.cats).find((c) => c.name === 'Groceries');
  s.cats[g.id] = { ...g, name: 'Food', updatedAt: Date.now() };
  importText(s, DEC);
  assert.equal(live(s.cats).filter((c) => c.type === 'expense').length, 2);
  assert.ok(live(s.txs).filter((t) => t.note === 'lidl').every((t) => t.catId === g.id));
});

test('imports into an existing default category by name instead of duplicating it', () => {
  const s = seedCategories(emptyState());
  const before = live(s.cats).length;
  importText(s, NOV);
  assert.equal(live(s.cats).length, before);
});

test('detects month-first slash dates and handles header noise', () => {
  const text = ['1Money export', '', HEADER, '11/25/2026,Expense,Card,Groceries,5.00,USD,5.00,USD,,x', '12/01/2026,Expense,Card,Groceries,1,234.50,USD,,,,y']
    .join('\n').replace('1,234.50', '"1,234.50"');
  const p = parse1Money(text);
  assert.equal(p.dateOrder, 'MDY');
  assert.equal(p.rows[0].date, '2026-11-25');
  assert.equal(p.rows[1].date, '2026-12-01');
  assert.equal(p.rows[1].amount, 123450);
  assert.equal(detectDateOrder(['01/02/2026', '25/02/2026']), 'DMY');
});

test('number and amount parsing', () => {
  assert.equal(parseNumber('1 234,56'), 123456);
  assert.equal(parseNumber('1.234,56'), 123456);
  assert.equal(parseNumber('-50.5'), 5050);
  assert.equal(parseNumber('1,234'), 123400);
  assert.equal(parseAmount('12+8,5'), 2050);
  assert.equal(parseAmount('50'), 5000);
  assert.ok(Number.isNaN(parseAmount('5,123')));
  assert.ok(Number.isNaN(parseAmount('abc')));
});

test('real export layout: income into an account not used for expenses, trailing balance table', () => {
  const text = [
    '"DATE","TYPE","FROM ACCOUNT","TO ACCOUNT / TO CATEGORY","AMOUNT","CURRENCY","AMOUNT 2","CURRENCY 2","TAGS","NOTES"',
    '"02.03.2024","Expense","Gotówka","Książki","3","EUR","4.50","USD","","multi',
    'line  "',
    '"01.03.2024","Income","Konto oszczędnościowe","Premia","20","PLN","20","PLN","",""',
    ',', ',',
    '"NAME","BALANCE","CURRENCY"',
    '"Gotówka","6","EUR"',
    '"Konto oszczędnościowe","10","PLN"',
    ',',
  ].join('\n');
  const p = parse1Money(text);
  assert.equal(p.skipped, 0);
  assert.deepEqual(p.rows.map((r) => [r.type, r.category, r.note]), [['expense', 'Książki', 'multi line'], ['income', 'Premia', '']]);
});

test('legacy layout where income comes from the category is still read correctly', () => {
  const text = [HEADER, '01.11.2026,Expense,Karta,Groceries,5,PLN,5,PLN,,', '10.11.2026,Income,Salary,Karta,100,PLN,100,PLN,,'].join('\n');
  assert.equal(parse1Money(text).rows[1].category, 'Salary');
});

test('Polish 1Money export: localised headers, types and balance table', () => {
  const text = [
    '\uFEFF"DATA","TYP","Z KONTA","NA KONTO/DO KATEGORII","KWOTA","WALUTA","KWOTA 2","WALUTA 2","ETYKIETY","NOTATKI"',
    '"05.03.2026","Wydatek","Portfel","Artykuły spożywcze","12","PLN","12","PLN","","Sklep "',
    '"4.3.2026","Przychód","Portfel","Zwrot","7","PLN","7","PLN","","Zwrot "',
    '"4.3.2026","Wydatek","Portfel","Dom ","30","PLN","30","PLN","","Żarówki "',
    '"",""', '"",""',
    '"NAZWA","SALDO","WALUTA"',
    '"Portfel","100","PLN"',
    '"Konto","0","PLN"',
    '"",""',
  ].join('\n');
  const p = parse1Money(text);
  assert.equal(p.skipped, 0);
  assert.deepEqual(p.rows.map((r) => [r.date, r.type, r.category, r.amount, r.note]), [
    ['2026-03-05', 'expense', 'Artykuły spożywcze', 1200, 'Sklep'],
    ['2026-03-04', 'income', 'Zwrot', 700, 'Zwrot'],
    ['2026-03-04', 'expense', 'Dom', 3000, 'Żarówki'],
  ]);
});

test('unknown header language falls back to 1Money column order', () => {
  const text = ['"D","T","F","C","A","CUR","A2","CUR2","TAGS","N"', '"1.2.2026","Expense","Karta","Food","5","PLN","5","PLN","","x"'].join('\n');
  assert.deepEqual(parse1Money(text).rows.map((r) => [r.category, r.note]), [['Food', 'x']]);
});

test('categories get icons that match their meaning', () => {
  const icon = (name, type = 'expense') => styleFor(name, type)?.icon;
  assert.equal(icon('Artykuły spożywcze'), '🛒');
  assert.equal(icon('Restauracja'), '🍽️');
  assert.equal(icon('Elektronika'), '💻');
  assert.equal(icon('Rachunki'), '🧾');
  assert.equal(icon('Kredyt'), '🏦');
  assert.equal(icon('Zdrowie'), '💊');
  assert.equal(icon('Inne'), '📦');
  assert.equal(icon('Zosia'), '❤️');
  assert.equal(icon('Wynagrodzenie', 'income'), '💼');
  assert.equal(icon('Olx', 'income'), '🏷️');
  assert.equal(icon('Other', 'income'), '💰');
  assert.equal(styleFor('xyz qq', 'expense'), null);
});

test('restyling replaces placeholder letters only and leaves custom icons alone', () => {
  const s = emptyState();
  s.cats.a = { id: 'a', type: 'expense', name: 'Dom', icon: 'D', color: '#000', updatedAt: 1 };
  s.cats.b = { id: 'b', type: 'expense', name: 'Zdrowie', icon: '🩺', color: '#123', updatedAt: 1 };
  s.cats.c = { id: 'c', type: 'expense', name: 'Qwz qq', icon: 'Q', color: '#000', updatedAt: 1 };
  assert.equal(restyleImported(s, 5), 1);
  assert.deepEqual([s.cats.a.icon, s.cats.a.updatedAt, s.cats.b.icon, s.cats.c.icon], ['🏠', 5, '🩺', 'Q']);
  assert.equal(restyleImported(s, 9), 0);
});
