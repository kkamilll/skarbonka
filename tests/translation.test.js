const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { reqJson } = require('./helpers');
const { db, translateOldData } = require('../server/db');

describe('Data from the Polish version', () => {
  const backup = {
    bills: [{ id: 'b1', name: 'Czynsz', amount: 100, category: 'Dom i rachunki', frequency: 'monthly', due_day: 5 }],
    goals: [{ id: 'g1', name: 'Rower', target_amount: 500, current_amount: 50 }],
    transactions: [
      { id: 't1', type: 'deposit', amount: 50, category: 'Cel', goal_id: 'g1', timestamp: 1 },
      { id: 't2', type: 'deposit', amount: 30, category: 'Przeniesienie', timestamp: 2 }
    ],
    debts: [{ id: 1, debtor_name: 'Ola', creditor_name: 'Ja', title: 'Rozliczenie', amount: 20, remaining_amount: 20, created_at: '2026-01-01 10:00:00' }]
  };
  const check = async () => {
    const data = (await reqJson('/api/all-data')).data;
    assert.equal(data.bills.find(b => b.id === 'b1').category, 'Home and bills');
    assert.equal(data.bills.find(b => b.id === 'b1').name, 'Czynsz', 'names typed by the user stay');
    assert.deepEqual(data.transactions.map(t => t.category), ['Transfer', 'Goal']);
    const debts = (await reqJson('/api/debts')).data;
    assert.deepEqual(debts.map(d => [d.creditor_name, d.title]), [['Me', 'Debt']]);
  };

  it('translates an old backup and does not duplicate debts when it is restored twice', async () => {
    for (let i = 0; i < 2; i++) assert.equal((await reqJson('/api/backup/import', { method: 'POST', body: backup })).status, 200);
    await check();
  });

  it('translates an old database', async () => {
    db.exec("UPDATE bills SET category = 'Dom i rachunki'; UPDATE debts SET creditor_name = 'Ja', title = 'Rozliczenie'");
    db.exec("UPDATE transactions SET category = 'Cel' WHERE id = 't1'; UPDATE transactions SET category = 'Przeniesienie' WHERE id = 't2'");
    translateOldData();
    await check();
  });
});
