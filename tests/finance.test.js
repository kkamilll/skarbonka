const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { reqJson } = require('./helpers');

describe('Wpisy, oszczędności i rozliczenia', () => {
  it('obsługuje rachunki, oznaczanie płatności, oszczędności i ochronę przed ujemnym saldem', async () => {
    const billRes = await reqJson('/api/bills', {
      method: 'POST',
      body: { name: 'Prąd PGE', amount: 210.5, category: 'Dom i rachunki', frequency: 'monthly', due_day: 10 }
    });
    assert.equal(billRes.status, 201);
    const billId = billRes.data.id;

    const toggleRes = await reqJson(`/api/bills/${billId}/toggle-paid`, {
      method: 'POST',
      body: { month: '2026-12' }
    });
    assert.equal(toggleRes.status, 200);
    assert.equal(toggleRes.data.isPaid, true);

    // Wypłata z pustych oszczędności musi zostać zablokowana
    const overWithdraw = await reqJson('/api/transactions', {
      method: 'POST',
      body: { type: 'withdraw', amount: 50 }
    });
    assert.equal(overWithdraw.status, 400);

    const dep = await reqJson('/api/transactions', {
      method: 'POST',
      body: { type: 'deposit', amount: 300, note: 'Premia' }
    });
    assert.equal(dep.status, 201);

    const wd = await reqJson('/api/transactions', {
      method: 'POST',
      body: { type: 'withdraw', amount: 100, note: 'Wypłata' }
    });
    assert.equal(wd.status, 201);

    // Cel oszczędnościowy
    const goal = await reqJson('/api/goals', {
      method: 'POST',
      body: { name: 'Wakacje', icon: '🏖️', target_amount: 3000, current_amount: 500 }
    });
    assert.equal(goal.status, 201);

    const contrib = await reqJson(`/api/goals/${goal.data.id}/contribute`, {
      method: 'POST',
      body: { type: 'deposit', amount: 150 }
    });
    assert.equal(contrib.status, 200);
    assert.equal(contrib.data.current_amount, 650);

    // Pieniądze na celu nie mieszają się z oszczędnościami bez celu (300 - 100 = 200)
    const tooMuch = await reqJson('/api/transactions', { method: 'POST', body: { type: 'withdraw', amount: 201 } });
    assert.equal(tooMuch.status, 400);

    // Usunięcie operacji na celu cofa ją też w samym celu
    const goalTx = (await reqJson('/api/transactions')).data.find(t => t.goal_id === goal.data.id);
    assert.equal((await reqJson(`/api/transactions/${goalTx.id}`, { method: 'DELETE' })).status, 200);
    assert.equal((await reqJson('/api/goals')).data[0].current_amount, 500);

    // Nie da się usunąć wpłaty, która została już wypłacona
    assert.equal((await reqJson(`/api/transactions/${dep.data.id}`, { method: 'DELETE' })).status, 400);

    // Usunięcie celu oddaje pieniądze do oszczędności bez celu (200 + 500)
    await reqJson(`/api/goals/${goal.data.id}`, { method: 'DELETE' });
    const all = await reqJson('/api/transactions', { method: 'POST', body: { type: 'withdraw', amount: 700 } });
    assert.equal(all.status, 201);
  });

  it('zapisuje wpływy i zamienia zarobki ze starej kopii na wpływ co miesiąc', async () => {
    const old = { app: 'Bilans', settings: { monthly_income: 5000, living_budget: 1500 } };
    for (let i = 0; i < 2; i++) await reqJson('/api/backup/import', { method: 'POST', body: old });
    const data = (await reqJson('/api/all-data')).data;
    assert.deepEqual(data.bills.filter(b => b.kind === 'income').map(b => [b.name, b.amount]), [['Wypłata', 5000]]);
    assert.equal(data.settings.living_budget, 1500);
    assert.equal(data.settings.monthly_income, undefined);

    const bonus = await reqJson('/api/bills', { method: 'POST', body: { kind: 'income', name: 'Premia', amount: 300, frequency: 'once', due_date: '2026-12-20' } });
    assert.equal(bonus.data.kind, 'income');
  });

  it('zapisuje płatność automatyczną i termin celu, także przez kopię zapasową', async () => {
    const bill = await reqJson('/api/bills', { method: 'POST', body: { name: 'Netflix', amount: 49, category: 'Subskrypcje', autopay: 1 } });
    assert.equal(bill.data.autopay, 1);
    const goal = await reqJson('/api/goals', { method: 'POST', body: { name: 'Rower', target_amount: 2000, target_date: '2027-06-01' } });
    assert.equal(goal.data.target_date, '2027-06-01');

    const backup = (await reqJson('/api/backup')).data;
    await reqJson(`/api/bills/${bill.data.id}`, { method: 'DELETE' });
    await reqJson(`/api/goals/${goal.data.id}`, { method: 'DELETE' });
    assert.equal((await reqJson('/api/backup/import', { method: 'POST', body: backup })).status, 200);
    const restored = (await reqJson('/api/all-data')).data;
    assert.equal(restored.bills.find(b => b.id === bill.data.id).autopay, 1);
    assert.equal(restored.goals.find(g => g.id === goal.data.id).target_date, '2027-06-01');
  });

  it('obsługuje rozliczenia, zrzutki, edycję długu oraz kopię JSON bez duplikatów', async () => {
    const plnDebt = await reqJson('/api/debts', {
      method: 'POST',
      body: { debtor_name: 'Marek', creditor_name: 'Ja', amount: 120, currency: 'PLN', title: 'Obiad' }
    });
    assert.equal(plnDebt.status, 201);

    const eurDebt = await reqJson('/api/debts', {
      method: 'POST',
      body: { debtor_name: 'Anna', creditor_name: 'Ja', amount: 40, currency: 'EUR', title: 'Bilety' }
    });
    assert.equal(eurDebt.status, 201);

    // Edycja długu
    const edited = await reqJson(`/api/debts/${plnDebt.data.id}`, {
      method: 'PUT',
      body: { title: 'Obiad i kawa', amount: 140 }
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.data.amount, 140);
    assert.equal(edited.data.remaining_amount, 140);

    // Eksport i dwukrotny import kopii zapasowej (brak duplikowania rozliczeń)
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

  it('dzieli zrzutkę co do grosza i rozpoznaje osoby niezależnie od wielkości polskich liter', async () => {
    const split = (include_payer, people) => reqJson('/api/debts/split', {
      method: 'POST',
      body: { payer_name: 'Ja', total_amount: 100, title: 'Pizza', people, include_payer }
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
      body: { debtor_name: 'Ola', creditor_name: 'Ja', amount: -50 }
    });
    assert.equal(negative.status, 400);
  });
});
