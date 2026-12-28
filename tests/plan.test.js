const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');

// Calculations from the interface, without a browser.
describe('Monthly plan', () => {
  let app;
  const bill = data => ({ kind: 'expense', frequency: 'monthly', active: 1, autopay: 0, paid_months: '[]', due_day: 10, due_date: '', created_at: 0, ...data });

  before(async () => {
    app = await import('../public/js/state.js');
    app.state.settings = { living_budget: 1800, savings_goal: 600 };
    app.state.bills = [
      bill({ kind: 'income', amount: 5000 }),
      bill({ kind: 'income', frequency: 'once', due_date: '2026-03-05', amount: 200 }),
      bill({ amount: 1000 }),
      bill({ amount: 300, active: 0 }),
      bill({ amount: 1200, frequency: 'yearly', due_month: 6 }),
      bill({ amount: 80.1, frequency: 'once', due_date: '2026-03-02' }),
      bill({ amount: 19.9, frequency: 'once', due_date: '2026-04-02' })
    ];
  });

  it('does not count purchases twice next to the everyday budget', () => {
    const p = app.plan('2026-03');
    assert.equal(p.income, 5200);
    assert.equal(p.fixed, 1000, 'without the paused bill');
    assert.equal(p.reserve, 100, 'one twelfth of yearly bills');
    assert.equal(p.left, 1800 - 80.1);
    assert.equal(p.free, 5200 - 1000 - 100 - 600 - 1800);
  });

  it('moves a due date on the 31st to the last day of a shorter month', () => {
    app.state.bills = [bill({ amount: 10, due_day: 31 })];
    assert.equal(app.monthlyPayments('2026-02')[0].date, '2026-02-28');
  });

  it('offsets debts in both directions, separately for each currency', () => {
    const debt = (debtor_name, creditor_name, remaining_amount, currency = 'PLN') => ({ debtor_name, creditor_name, remaining_amount, currency, status: 'ACTIVE' });
    assert.deepEqual(app.debtTotals([debt('Ola', 'Me', 50), debt('me', 'Ola', 20), debt('Ola', 'Me', 10, 'EUR'), debt('Ola', 'Marek', 99)]), { PLN: 30, EUR: 10 });
  });
});
