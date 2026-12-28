const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { reqJson } = require('./helpers');

describe('Category limits', () => {
  const save = category_limits => reqJson('/api/settings', { method: 'POST', body: { category_limits } });
  const settings = async () => (await reqJson('/api/all-data')).data.settings;

  it('saves limits, skips empty and unknown ones and rejects bad amounts', async () => {
    assert.equal((await save({ Food: '800', Car: '', Health: 0, Yacht: 5 })).status, 200);
    assert.deepEqual((await settings()).category_limits, { Food: 800 });
    assert.equal((await save({ Food: -1 })).status, 400);
    assert.equal((await save({ Food: 'abc' })).status, 400);
    assert.deepEqual((await settings()).category_limits, { Food: 800 });
  });

  it('keeps limits when the plan is saved and restores them from a backup', async () => {
    await reqJson('/api/settings', { method: 'POST', body: { living_budget: 1500 } });
    assert.deepEqual((await settings()).category_limits, { Food: 800 });
    const backup = (await reqJson('/api/backup')).data;
    await save({});
    assert.deepEqual((await settings()).category_limits, {});
    await reqJson('/api/backup/import', { method: 'POST', body: backup });
    assert.deepEqual(await settings(), { living_budget: 1500, savings_goal: 0, category_limits: { Food: 800 } });
    delete backup.settings.category_limits;
    await reqJson('/api/backup/import', { method: 'POST', body: backup });
    assert.deepEqual((await settings()).category_limits, { Food: 800 }, 'a backup from an older version leaves limits alone');
  });

  it('counts one-off expenses of the month against the limit', async () => {
    const app = await import('../public/js/state.js');
    const bill = data => ({ kind: 'expense', frequency: 'once', paid_months: '[]', created_at: 0, ...data });
    app.state.settings = { category_limits: { Food: 100, Car: 50 } };
    app.state.bills = [
      bill({ category: 'Food', amount: 80.1, due_date: '2026-03-02' }),
      bill({ category: 'Food', amount: 30, due_date: '2026-03-09' }),
      bill({ category: 'Food', amount: 500, due_date: '2026-04-01' }),
      bill({ category: 'Food', amount: 500, frequency: 'monthly', due_day: 5, due_date: '' }),
      bill({ category: 'Health', amount: 20, due_date: '2026-03-03' })
    ];
    assert.deepEqual(app.categorySpending('2026-03'), [
      { name: 'Food', amount: 110.1, limit: 100, left: -10.1 },
      { name: 'Car', amount: 0, limit: 50, left: 50 },
      { name: 'Health', amount: 20, limit: 0, left: -20 }
    ]);
  });
});
