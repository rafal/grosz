import test from 'node:test';
import assert from 'node:assert/strict';
import { limitStatus, debtBalance, debtSplit, findPlan, limitsUsage, savedSoFar, projectPlan, daysLater, crossedMilestone } from '../js/plan.js';

const zl = (n) => n * 100;
const tx = (id, catId, date, amount, note = '') => [id, { id, type: 'expense', catId, date, amount: zl(amount), note, updatedAt: 1 }];

test('limit status turns near at 80% and over above 100%', () => {
  assert.equal(limitStatus(zl(50), 0), null);
  assert.equal(limitStatus(zl(79), zl(100)).level, 'ok');
  assert.equal(limitStatus(zl(80), zl(100)).level, 'near');
  assert.equal(limitStatus(zl(100), zl(100)).level, 'near');
  assert.deepEqual(limitStatus(zl(130), zl(100)), { left: zl(-30), ratio: 1.3, level: 'over' });
});

const debtCat = { id: 'k', type: 'expense', name: 'Loans', debts: [
  { id: 'a', name: 'BankA', balance: zl(10000), asOf: '2027-01-15', rate: 12, payment: zl(500), match: 'banka' },
] };

test('an installment pays the month\'s interest first, only the rest lowers the debt', () => {
  const state = { cats: { k: debtCat }, txs: Object.fromEntries([
    tx('t0', 'k', '2027-01-10', 999, 'BankA'),
    tx('t1', 'k', '2027-01-20', 500, 'BankA rata'),
    tx('t2', 'k', '2027-01-21', 300, 'other loan'),
  ]) };
  assert.equal(debtBalance(state, debtCat, debtCat.debts[0], '2027-01-31'), zl(9600));
});

test('an overpayment in the same month goes fully to the debt, next month interest is on the lower debt', () => {
  const state = { cats: { k: debtCat }, txs: Object.fromEntries([
    tx('t1', 'k', '2027-01-20', 500, 'BankA'),
    tx('t2', 'k', '2027-01-25', 2500, 'banka nadpłata'),
    tx('t3', 'k', '2027-02-20', 500, 'BankA'),
  ]) };
  assert.equal(debtBalance(state, debtCat, debtCat.debts[0], '2027-01-31'), zl(7100));
  assert.equal(debtBalance(state, debtCat, debtCat.debts[0], '2027-02-28'), zl(7100 - (500 - 71)));
});

test('a month paying less than its interest does not lower the debt, a future-dated payment is not counted yet', () => {
  const state = { cats: { k: debtCat }, txs: Object.fromEntries([tx('t1', 'k', '2027-01-20', 60, 'BankA'), tx('t2', 'k', '2027-03-01', 500, 'BankA')]) };
  assert.equal(debtBalance(state, debtCat, debtCat.debts[0], '2027-02-15'), zl(10000));
});

test('the split shows how much of a new payment is interest and how much lowers the debt', () => {
  const d = debtCat.debts[0];
  const none = { cats: { k: debtCat }, txs: {} };
  assert.deepEqual(debtSplit(none, debtCat, d, '2027-01-31', zl(500)), { before: zl(10000), after: zl(9600), toInterest: zl(100), toPrincipal: zl(400) });
  const paidInstallment = { cats: { k: debtCat }, txs: Object.fromEntries([tx('t1', 'k', '2027-01-20', 500, 'BankA')]) };
  assert.deepEqual(debtSplit(paidInstallment, debtCat, d, '2027-01-31', zl(2000)), { before: zl(9600), after: zl(7600), toInterest: 0, toPrincipal: zl(2000) });
  assert.deepEqual(debtSplit(paidInstallment, debtCat, d, '2027-01-31', zl(500), 't1'), { before: zl(10000), after: zl(9600), toInterest: zl(100), toPrincipal: zl(400) });
});

test('a debt paid off in full stays at zero', () => {
  const state = { cats: { k: debtCat }, txs: Object.fromEntries([tx('t1', 'k', '2027-02-01', 20000, 'BankA')]) };
  assert.equal(debtBalance(state, debtCat, debtCat.debts[0], '2027-06-01'), 0);
});

test('plan is found from category fields and saved amount includes the starting balance', () => {
  const sav = { id: 's', type: 'expense', name: 'Safety', goal: { target: zl(3000), monthly: zl(1000), start: zl(200) } };
  const state = { cats: { s: sav, k: debtCat, x: { id: 'x', type: 'expense', name: 'Fun', limit: zl(100) } }, txs: Object.fromEntries([tx('t1', 's', '2027-01-02', 300)]) };
  const p = findPlan(state);
  assert.equal(p.savings.id, 's');
  assert.equal(p.debtCat.id, 'k');
  assert.deepEqual(p.limits.map((c) => c.id), ['x']);
  assert.ok(p.goalCatIds.has('s') && p.goalCatIds.has('k'));
  assert.equal(savedSoFar(state, sav), zl(500));
  assert.equal(findPlan({ cats: { x: { id: 'x', type: 'expense', name: 'Fun' } }, txs: {} }), null);
});

test('projection fills savings first, then pays the higher rate debt first', () => {
  const r = projectPlan({
    saved: 0, target: zl(2000), monthly: zl(1000), today: '2027-01-15',
    debts: [{ id: 'low', now: zl(1500), rate: 6, payment: zl(100) }, { id: 'high', now: zl(1000), rate: 20, payment: zl(100) }],
  });
  assert.equal(r.savingsDone, '2027-03');
  assert.ok(r.doneAt.high < r.doneAt.low, JSON.stringify(r));
  assert.equal(r.debtFree, r.doneAt.low);
});

test('more money per month never makes the debt-free date later', () => {
  const base = { saved: 0, target: zl(20000), today: '2027-01-01', debts: [{ id: 'a', now: zl(60000), rate: 15, payment: zl(900) }, { id: 'b', now: zl(25000), rate: 9, payment: zl(400) }] };
  const dates = [4000, 8000, 12000].map((m) => projectPlan({ ...base, monthly: zl(m) }).debtFree);
  assert.ok(dates[0] > dates[1] && dates[1] > dates[2], dates.join(' '));
});

test('days later and milestones', () => {
  assert.equal(daysLater(zl(3040), zl(10000)), 9);
  assert.equal(daysLater(zl(500), 0), 0);
  assert.equal(crossedMilestone(zl(4900), zl(5100), zl(5000)), zl(5000));
  assert.equal(crossedMilestone(zl(5100), zl(5200), zl(5000)), null);
  assert.equal(crossedMilestone(zl(5100), zl(4000), zl(5000)), null);
});

test('limits usage counts only categories that have a limit', () => {
  const plan = { limits: [{ id: 'a', limit: zl(100) }, { id: 'b', limit: zl(50) }] };
  const txs = [
    { type: 'expense', catId: 'a', amount: zl(80) },
    { type: 'expense', catId: 'b', amount: zl(90) },
    { type: 'expense', catId: 'c', amount: zl(1000) },
    { type: 'income', catId: 'a', amount: zl(5) },
  ];
  assert.deepEqual(limitsUsage(txs, plan), { spent: zl(170), total: zl(150) });
});
