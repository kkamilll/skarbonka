const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { reqJson } = require('./helpers');

describe('Konto główne', () => {
  it('sprowadza wszystko do jednego konta i niczego nie liczy dwa razy', async () => {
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

    // Ruch tuż przed wpisaniem stanu jest już w nim zawarty.
    await send('/api/transactions', { type: 'deposit', amount: 70 });
    await new Promise(r => setTimeout(r, 5));
    assert.equal((await view()).account.balance, null);
    assert.equal((await reqJson('/api/account', { method: 'POST', body: { balance: '' } })).status, 400);
    await send('/api/account', { balance: 1000 });
    await expectBalance(1000, 'start');

    const shop = await send('/api/bills', { name: 'Sklep', amount: 100, frequency: 'once', due_date: today });
    await expectBalance(900, 'wydatek');
    await send(`/api/bills/${shop.id}`, { amount: 80 }, 'PUT');
    await expectBalance(920, 'zmiana wydatku');
    await send('/api/bills', { name: 'Stare', amount: 500, frequency: 'once', due_date: iso(new Date(now - 5 * 86400000)) });
    await send('/api/bills', { name: 'Przyszłe', amount: 500, frequency: 'once', due_date: iso(new Date(+now + 5 * 86400000)) });
    await expectBalance(920, 'sprzed stanu i z przyszłości');

    await send('/api/bills', { kind: 'income', name: 'Pensja', amount: 2000, frequency: 'monthly', due_day: now.getDate() });
    await expectBalance(2920, 'wypłata');
    await expectBalance(2920, 'wypłata tylko raz');

    const rent = await send('/api/bills', { name: 'Najem', amount: 700, frequency: 'monthly', due_day: 28 });
    await send(`/api/bills/${rent.id}/toggle-paid`, { month });
    await expectBalance(2220, 'odhaczona opłata');
    await send(`/api/bills/${rent.id}/toggle-paid`, { month });
    await expectBalance(2920, 'cofnięta opłata');
    const past = '2020-01';
    await send(`/api/bills/${rent.id}/toggle-paid`, { month: past });
    await send(`/api/bills/${rent.id}`, { amount: 900 }, 'PUT');
    await expectBalance(2220, 'podwyżka nie zmienia zapłaconych miesięcy');

    const goal = await send('/api/goals', { name: 'Konto', target_amount: 1000, current_amount: 50 });
    await send(`/api/goals/${goal.id}/contribute`, { type: 'deposit', amount: 200 });
    await expectBalance(2020, 'odłożone');
    await send(`/api/goals/${goal.id}`, undefined, 'DELETE');
    await expectBalance(2020, 'usunięty cel');
    await send('/api/transactions', { type: 'withdraw', amount: 200 });
    await expectBalance(2220, 'wyjęte');

    const lent = await send('/api/debts', { debtor_name: 'Iga', creditor_name: 'Ja', amount: 50, on_account: 1 });
    await expectBalance(2170, 'pożyczone');
    await send(`/api/debts/${lent.id}/pay`, { amount: 30 });
    await expectBalance(2200, 'oddana część');
    const old = await send('/api/debts', { debtor_name: 'Ja', creditor_name: 'Iga', amount: 40, on_account: 0 });
    await expectBalance(2200, 'stary dług');
    await send(`/api/debts/${old.id}/pay`, { amount: 40 });
    await expectBalance(2160, 'oddaję');
    await send('/api/debts', { debtor_name: 'Iga', creditor_name: 'Ja', amount: 10, currency: 'EUR', on_account: 1 });
    await expectBalance(2160, 'obca waluta');

    // Płacę 100 zł za trzy osoby: 33,34 to mój wydatek, 66,66 pożyczone. Z konta schodzi równo 100.
    await send('/api/debts/split', { payer_name: 'Ja', total_amount: 100, title: 'Obiad', people: 'Iga, Leon', include_payer: true, category: 'Jedzenie' });
    await expectBalance(2060, 'podział, płacę ja');
    assert.equal((await view()).bills.find(b => b.name === 'Obiad').amount, 33.34);
    // Płaci ktoś inny: mój wydatek jest, ale konto bez zmian.
    await send('/api/debts/split', { payer_name: 'Leon', total_amount: 90, title: 'Kino', people: 'Ja, Iga', include_payer: true });
    await expectBalance(2060, 'podział, płaci ktoś inny');
    assert.equal((await view()).bills.find(b => b.name === 'Kino').amount, 30);

    await send('/api/backup/import', (await reqJson('/api/backup')).data);
    await expectBalance(2060, 'po wczytaniu kopii');
    await new Promise(r => setTimeout(r, 1100));
    await send('/api/account', { balance: '-20,5' });
    await expectBalance(-20.5, 'poprawiony stan');
  });
});
