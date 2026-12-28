const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { reqJson } = require('./helpers');

describe('Entries, savings and debts', () => {
  it('handles bills, marking payments, savings and protection against a negative balance', async () => {
    const billRes = await reqJson('/api/bills', {
      method: 'POST',
      body: { name: 'Electricity', amount: 210.5, category: 'Home and bills', frequency: 'monthly', due_day: 10 }
    });
    assert.equal(billRes.status, 201);
    const billId = billRes.data.id;

    const toggleRes = await reqJson(`/api/bills/${billId}/toggle-paid`, {
      method: 'POST',
      body: { month: '2026-12' }
    });
    assert.equal(toggleRes.status, 200);
    assert.equal(toggleRes.data.isPaid, true);

    // Withdrawing from empty savings must be blocked
    const overWithdraw = await reqJson('/api/transactions', {
      method: 'POST',
      body: { type: 'withdraw', amount: 50 }
    });
    assert.equal(overWithdraw.status, 400);

    const dep = await reqJson('/api/transactions', {
      method: 'POST',
      body: { type: 'deposit', amount: 300, note: 'Bonus' }
    });
    assert.equal(dep.status, 201);

    const wd = await reqJson('/api/transactions', {
      method: 'POST',
      body: { type: 'withdraw', amount: 100, note: 'Withdrawal' }
    });
    assert.equal(wd.status, 201);

    // Savings goal
    const goal = await reqJson('/api/goals', {
      method: 'POST',
      body: { name: 'Holiday', icon: '🏖️', target_amount: 3000, current_amount: 500 }
    });
    assert.equal(goal.status, 201);

    const contrib = await reqJson(`/api/goals/${goal.data.id}/contribute`, {
      method: 'POST',
      body: { type: 'deposit', amount: 150 }
    });
    assert.equal(contrib.status, 200);
    assert.equal(contrib.data.current_amount, 650);

    // Money in a goal doesn't mix with savings without a goal (300 - 100 = 200)
    const tooMuch = await reqJson('/api/transactions', { method: 'POST', body: { type: 'withdraw', amount: 201 } });
    assert.equal(tooMuch.status, 400);

    // Deleting a goal transaction also undoes it in the goal itself
    const goalTx = (await reqJson('/api/transactions')).data.find(t => t.goal_id === goal.data.id);
    assert.equal((await reqJson(`/api/transactions/${goalTx.id}`, { method: 'DELETE' })).status, 200);
    assert.equal((await reqJson('/api/goals')).data[0].current_amount, 500);

    // A deposit that has already been withdrawn cannot be deleted
    assert.equal((await reqJson(`/api/transactions/${dep.data.id}`, { method: 'DELETE' })).status, 400);

    // Deleting a goal returns its money to savings without a goal (200 + 500)
    await reqJson(`/api/goals/${goal.data.id}`, { method: 'DELETE' });
    const all = await reqJson('/api/transactions', { method: 'POST', body: { type: 'withdraw', amount: 700 } });
    assert.equal(all.status, 201);
  });

  it('saves income and turns earnings from an old backup into monthly income', async () => {
    const old = { app: 'Bilans', settings: { monthly_income: 5000, living_budget: 1500 } };
    for (let i = 0; i < 2; i++) await reqJson('/api/backup/import', { method: 'POST', body: old });
    const data = (await reqJson('/api/all-data')).data;
    assert.deepEqual(data.bills.filter(b => b.kind === 'income').map(b => [b.name, b.amount]), [['Salary', 5000]]);
    assert.equal(data.settings.living_budget, 1500);
    assert.equal(data.settings.monthly_income, undefined);

    const bonus = await reqJson('/api/bills', { method: 'POST', body: { kind: 'income', name: 'Bonus', amount: 300, frequency: 'once', due_date: '2026-12-20' } });
    assert.equal(bonus.data.kind, 'income');
  });

  it('keeps automatic payments and goal dates, also through a backup', async () => {
    const bill = await reqJson('/api/bills', { method: 'POST', body: { name: 'Netflix', amount: 49, category: 'Subscriptions', autopay: 1 } });
    assert.equal(bill.data.autopay, 1);
    const goal = await reqJson('/api/goals', { method: 'POST', body: { name: 'Bike', target_amount: 2000, target_date: '2027-06-01' } });
    assert.equal(goal.data.target_date, '2027-06-01');

    const backup = (await reqJson('/api/backup')).data;
    await reqJson(`/api/bills/${bill.data.id}`, { method: 'DELETE' });
    await reqJson(`/api/goals/${goal.data.id}`, { method: 'DELETE' });
    assert.equal((await reqJson('/api/backup/import', { method: 'POST', body: backup })).status, 200);
    const restored = (await reqJson('/api/all-data')).data;
    assert.equal(restored.bills.find(b => b.id === bill.data.id).autopay, 1);
    assert.equal(restored.goals.find(g => g.id === goal.data.id).target_date, '2027-06-01');
  });

  it('handles debts, splits, editing a debt and a JSON backup without duplicates', async () => {
    const plnDebt = await reqJson('/api/debts', {
      method: 'POST',
      body: { debtor_name: 'Marek', creditor_name: 'Me', amount: 120, currency: 'PLN', title: 'Lunch' }
    });
    assert.equal(plnDebt.status, 201);

    const eurDebt = await reqJson('/api/debts', {
      method: 'POST',
      body: { debtor_name: 'Anna', creditor_name: 'Me', amount: 40, currency: 'EUR', title: 'Tickets' }
    });
    assert.equal(eurDebt.status, 201);

    // Editing a debt
    const edited = await reqJson(`/api/debts/${plnDebt.data.id}`, {
      method: 'PUT',
      body: { title: 'Lunch and coffee', amount: 140 }
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.data.amount, 140);
    assert.equal(edited.data.remaining_amount, 140);

    // Exporting and re-importing a backup (debts are not duplicated)
    const backup = await reqJson('/api/backup');
    assert.equal(backup.status, 200);

    const imp = await reqJson('/api/backup/import', {
      method: 'POST',
      body: backup.data
    });
    assert.equal(imp.status, 200);

    const debtsAfterReimport = await reqJson('/api/debts');
    assert.equal(debtsAfterReimport.data.length, 2);
  });

  it('splits a bill to the cent and recognises people regardless of case, including Polish letters', async () => {
    const split = (include_payer, people) => reqJson('/api/debts/split', {
      method: 'POST',
      body: { payer_name: 'Me', total_amount: 100, title: 'Pizza', people, include_payer }
    });

    const without = await split(false, ['Łukasz', 'Żaneta', 'Ola']);
    assert.equal(without.status, 201);
    assert.deepEqual(without.data.debts.map(d => d.amount), [33.34, 33.33, 33.33]);

    const withPayer = await split(true, ['łukasz', 'ŻANETA']);
    assert.deepEqual(withPayer.data.debts.map(d => d.amount), [33.33, 33.33]);

    const people = await reqJson('/api/people');
    assert.equal(people.data.filter(p => p.toLowerCase() === 'łukasz').length, 1);

    const negative = await reqJson('/api/debts', {
      method: 'POST',
      body: { debtor_name: 'Ola', creditor_name: 'Me', amount: -50 }
    });
    assert.equal(negative.status, 400);
  });
});
