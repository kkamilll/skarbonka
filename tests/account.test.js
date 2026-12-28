const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { reqJson } = require('./helpers');

describe('Main account', () => {
  it('brings everything into one account and counts nothing twice', async () => {
    const send = async (url, body, method = 'POST') => {
      const res = await reqJson(url, { method, body });
      assert.ok(res.status < 300, `${url}: ${res.data.error}`);
      return res.data;
    };
    const view = async () => (await reqJson('/api/all-data')).data;
    const expectBalance = async (value, step) => assert.equal((await view()).account.balance, value, step);
    const now = new Date();
    const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const today = iso(now);
    const month = today.slice(0, 7);

    // A movement just before the balance is entered is already included in it.
    await send('/api/transactions', { type: 'deposit', amount: 70 });
    await new Promise(r => setTimeout(r, 5));
    assert.equal((await view()).account.balance, null);
    assert.equal((await reqJson('/api/account', { method: 'POST', body: { balance: '' } })).status, 400);
    await send('/api/account', { balance: 1000 });
    await expectBalance(1000, 'start');

    const shop = await send('/api/bills', { name: 'Shop', amount: 100, frequency: 'once', due_date: today });
    await expectBalance(900, 'expense');
    await send(`/api/bills/${shop.id}`, { amount: 80 }, 'PUT');
    await expectBalance(920, 'edited expense');
    await send('/api/bills', { name: 'Old', amount: 500, frequency: 'once', due_date: iso(new Date(now - 5 * 86400000)) });
    await send('/api/bills', { name: 'Future', amount: 500, frequency: 'once', due_date: iso(new Date(+now + 5 * 86400000)) });
    await expectBalance(920, 'before the balance and in the future');

    await send('/api/bills', { kind: 'income', name: 'Salary', amount: 2000, frequency: 'monthly', due_day: now.getDate() });
    await expectBalance(2920, 'salary');
    await expectBalance(2920, 'salary only once');

    const rent = await send('/api/bills', { name: 'Rent', amount: 700, frequency: 'monthly', due_day: 28 });
    await send(`/api/bills/${rent.id}/toggle-paid`, { month });
    await expectBalance(2220, 'bill marked as paid');
    await send(`/api/bills/${rent.id}/toggle-paid`, { month });
    await expectBalance(2920, 'bill undone');
    const past = '2020-01';
    await send(`/api/bills/${rent.id}/toggle-paid`, { month: past });
    await send(`/api/bills/${rent.id}`, { amount: 900 }, 'PUT');
    await expectBalance(2220, 'a price rise does not change paid months');

    const goal = await send('/api/goals', { name: 'Goal', target_amount: 1000, current_amount: 50 });
    await send(`/api/goals/${goal.id}/contribute`, { type: 'deposit', amount: 200 });
    await expectBalance(2020, 'saved');
    await send(`/api/goals/${goal.id}`, undefined, 'DELETE');
    await expectBalance(2020, 'deleted goal');
    await send('/api/transactions', { type: 'withdraw', amount: 200 });
    await expectBalance(2220, 'withdrawn');

    const lent = await send('/api/debts', { debtor_name: 'Iga', creditor_name: 'Me', amount: 50, on_account: 1 });
    await expectBalance(2170, 'lent');
    await send(`/api/debts/${lent.id}/pay`, { amount: 30 });
    await expectBalance(2200, 'partly repaid');
    const old = await send('/api/debts', { debtor_name: 'Me', creditor_name: 'Iga', amount: 40, on_account: 0 });
    await expectBalance(2200, 'old debt');
    await send(`/api/debts/${old.id}/pay`, { amount: 40 });
    await expectBalance(2160, 'I repay');
    await send('/api/debts', { debtor_name: 'Iga', creditor_name: 'Me', amount: 10, currency: 'EUR', on_account: 1 });
    await expectBalance(2160, 'foreign currency');

    // I pay 100 zł for three people: 33.34 is my expense, 66.66 is lent. Exactly 100 leaves the account.
    await send('/api/debts/split', { payer_name: 'Me', total_amount: 100, title: 'Lunch', people: 'Iga, Leon', include_payer: true, category: 'Food' });
    await expectBalance(2060, 'split, I pay');
    assert.equal((await view()).bills.find(b => b.name === 'Lunch').amount, 33.34);
    // Someone else pays: my expense is there, but the account doesn't change.
    await send('/api/debts/split', { payer_name: 'Leon', total_amount: 90, title: 'Cinema', people: 'Me, Iga', include_payer: true });
    await expectBalance(2060, 'split, someone else pays');
    assert.equal((await view()).bills.find(b => b.name === 'Cinema').amount, 30);

    await send('/api/backup/import', (await reqJson('/api/backup')).data);
    await expectBalance(2060, 'after restoring a backup');
    await new Promise(r => setTimeout(r, 1100));
    await send('/api/account', { balance: '-20,5' });
    await expectBalance(-20.5, 'corrected balance');
  });
});
