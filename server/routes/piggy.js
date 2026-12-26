const { db, runInTransaction } = require('../db');
const { MAX_AMOUNT, safeDecode, generateId, parseMoney, parseDate } = require('../utils');

const selectAllTransactions = db.prepare('SELECT * FROM transactions ORDER BY timestamp DESC');
const insertTransaction = db.prepare(
  'INSERT INTO transactions (id, type, amount, note, category, timestamp, goal_id) VALUES (?, ?, ?, ?, ?, ?, ?)'
);
const deleteTransaction = db.prepare('DELETE FROM transactions WHERE id = ?');

const selectAllGoals = db.prepare('SELECT * FROM goals ORDER BY created_at DESC');
const insertGoal = db.prepare(
  'INSERT INTO goals (id, name, icon, target_amount, current_amount, created_at, target_date) VALUES (?, ?, ?, ?, ?, ?, ?)'
);
const updateGoal = db.prepare(
  'UPDATE goals SET name = ?, icon = ?, target_amount = ?, current_amount = ?, target_date = ? WHERE id = ?'
);
const deleteGoal = db.prepare('DELETE FROM goals WHERE id = ?');

// Oszczędności bez przypisanego celu. Pieniądze na celach trzyma goals.current_amount.
function getPiggyBalance() {
  const row = db.prepare(
    "SELECT COALESCE(SUM(CASE WHEN type = 'deposit' THEN amount ELSE -amount END), 0) AS bal FROM transactions WHERE goal_id IS NULL AND category != 'Cel'"
  ).get();
  return Math.round((row?.bal || 0) * 100) / 100;
}

async function handlePiggyRoutes(req, res, pathname, helpers) {
  const { sendJson, readBody } = helpers;

  // OSZCZĘDNOŚCI
  if (req.method === 'GET' && pathname === '/api/transactions') {
    return sendJson(res, 200, selectAllTransactions.all());
  }

  if (req.method === 'POST' && pathname === '/api/transactions') {
    const data = await readBody(req);
    const id = generateId('tx');
    const type = data.type === 'withdraw' ? 'withdraw' : 'deposit';
    const amount = parseMoney(data.amount);
    if (!amount) {
      return sendJson(res, 400, { error: 'Podaj prawidłową kwotę większą od zera.' });
    }
    if (type === 'withdraw') {
      const bal = getPiggyBalance();
      if (amount > bal + 0.005) {
        return sendJson(res, 400, {
          error: `Bez przypisanego celu masz tylko ${bal.toFixed(2)} zł.`
        });
      }
    }
    const note = String(data.note || '').trim().substring(0, 100);
    const category = String(data.category || (type === 'deposit' ? 'Wpłata' : 'Wypłata')).trim().substring(0, 50);
    const timestamp = Date.now();

    insertTransaction.run(id, type, amount, note, category, timestamp, null);
    return sendJson(res, 201, { id, type, amount, note, category, timestamp });
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/transactions/')) {
    const id = safeDecode(pathname.replace('/api/transactions/', ''));
    const tx = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
    if (!tx) return sendJson(res, 404, { error: 'Nie znaleziono operacji.' });
    const delta = tx.type === 'deposit' ? -tx.amount : tx.amount;
    const goal = tx.goal_id ? db.prepare('SELECT * FROM goals WHERE id = ?').get(tx.goal_id) : null;
    const isFree = !tx.goal_id && tx.category !== 'Cel';
    if ((goal && goal.current_amount + delta < -0.005) || (isFree && getPiggyBalance() + delta < -0.005)) {
      return sendJson(res, 400, { error: 'Te pieniądze zostały już wypłacone. Usuń najpierw późniejszą wypłatę.' });
    }
    runInTransaction(() => {
      if (goal) {
        db.prepare('UPDATE goals SET current_amount = ? WHERE id = ?')
          .run(Math.max(0, Math.round((goal.current_amount + delta) * 100) / 100), goal.id);
      }
      deleteTransaction.run(id);
    });
    return sendJson(res, 200, { success: true, id });
  }

  // CELE OSZCZĘDNOŚCIOWE
  if (req.method === 'GET' && pathname === '/api/goals') {
    return sendJson(res, 200, selectAllGoals.all());
  }

  if (req.method === 'POST' && pathname === '/api/goals') {
    const data = await readBody(req);
    const id = generateId('goal');
    const name = String(data.name || 'Nowy cel').trim().substring(0, 100) || 'Nowy cel';
    const icon = String(data.icon || '🎯').trim().substring(0, 8) || '🎯';
    const target_amount = parseMoney(data.target_amount);
    const current_amount = parseMoney(data.current_amount, true) ?? 0;
    if (!target_amount) {
      return sendJson(res, 400, { error: 'Kwota celu musi być większa od zera.' });
    }
    const created_at = Date.now();
    const target_date = parseDate(data.target_date);
    insertGoal.run(id, name, icon, target_amount, current_amount, created_at, target_date);
    return sendJson(res, 201, { id, name, icon, target_amount, current_amount, created_at, target_date });
  }

  if (req.method === 'POST' && /^\/api\/goals\/[^/]+\/contribute$/.test(pathname)) {
    const id = safeDecode(pathname.split('/')[3]);
    const goal = db.prepare('SELECT * FROM goals WHERE id = ?').get(id);
    if (!goal) return sendJson(res, 404, { error: 'Nie znaleziono celu.' });

    const data = await readBody(req);
    const type = data.type === 'withdraw' ? 'withdraw' : 'deposit';
    const amount = parseMoney(data.amount);
    if (!amount) return sendJson(res, 400, { error: 'Kwota musi być większa od zera.' });
    if (type === 'withdraw' && amount > goal.current_amount + 0.005) {
      return sendJson(res, 400, { error: `Na tym celu jest tylko ${Number(goal.current_amount).toFixed(2)} zł.` });
    }

    const nextAmount = runInTransaction(() => {
      const updated = type === 'deposit'
        ? Math.min(MAX_AMOUNT, Math.round((goal.current_amount + amount) * 100) / 100)
        : Math.max(0, Math.round((goal.current_amount - amount) * 100) / 100);

      db.prepare('UPDATE goals SET current_amount = ? WHERE id = ?').run(updated, id);

      const note = String(data.note || '').trim() || goal.name;
      insertTransaction.run(generateId('tx_goal'), type, amount, note.substring(0, 100), 'Cel', Date.now(), id);
      return updated;
    });

    return sendJson(res, 200, { ...goal, current_amount: nextAmount });
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/goals/')) {
    const id = safeDecode(pathname.replace('/api/goals/', ''));
    const existing = db.prepare('SELECT * FROM goals WHERE id = ?').get(id);
    if (!existing) return sendJson(res, 404, { error: 'Nie znaleziono celu.' });

    const data = await readBody(req);
    const name = String(data.name ?? existing.name).trim().substring(0, 100) || existing.name;
    const icon = String(data.icon ?? existing.icon).trim().substring(0, 8) || '🎯';
    const target_amount = parseMoney(data.target_amount ?? existing.target_amount);
    const current_amount = parseMoney(data.current_amount ?? existing.current_amount, true) ?? 0;
    if (!target_amount) return sendJson(res, 400, { error: 'Kwota celu musi być większa od zera.' });

    const target_date = parseDate(data.target_date ?? existing.target_date);
    updateGoal.run(name, icon, target_amount, current_amount, target_date, id);
    return sendJson(res, 200, { ...existing, name, icon, target_amount, current_amount, target_date });
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/goals/')) {
    const id = safeDecode(pathname.replace('/api/goals/', ''));
    const goal = db.prepare('SELECT * FROM goals WHERE id = ?').get(id);
    if (!goal) return sendJson(res, 404, { error: 'Nie znaleziono celu.' });
    // Zebrane pieniądze nie znikają: wracają do oszczędności bez celu.
    runInTransaction(() => {
      if (goal.current_amount > 0) {
        insertTransaction.run(generateId('tx'), 'deposit', goal.current_amount, `Z usuniętego celu: ${goal.name}`.substring(0, 100), 'Przeniesienie', Date.now(), null);
      }
      deleteGoal.run(id);
    });
    return sendJson(res, 200, { success: true, id });
  }

  return false;
}

module.exports = {
  selectAllTransactions,
  selectAllGoals,
  handlePiggyRoutes
};
