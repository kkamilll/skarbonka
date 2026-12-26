const { db, runInTransaction } = require('../db');
const { localDateISO, parseMoney, validateCurrency, sanitizePersonName, generateId } = require('../utils');
const { insertBill, sanitizeBillInput } = require('./bills');
const { isMe } = require('../account');

// Unikalne osoby bez rozróżniania wielkości liter (zostaje pierwsza użyta pisownia).
function listPeople() {
  const rows = db.prepare(`
    SELECT id, debtor_name AS name FROM debts
    UNION ALL
    SELECT id, creditor_name AS name FROM debts
    ORDER BY id ASC
  `).all();
  const unique = new Map();
  for (const { name } of rows) {
    const key = name.toLowerCase();
    if (name && !unique.has(key)) unique.set(key, name);
  }
  return Array.from(unique.values()).sort((a, b) => a.localeCompare(b, 'pl'));
}

async function handleDebtRoutes(req, res, pathname, helpers) {
  const { sendJson, readBody } = helpers;

  if (req.method === 'GET' && pathname === '/api/people') {
    return sendJson(res, 200, listPeople());
  }

  if (req.method === 'GET' && pathname === '/api/debts') {
    const debts = db.prepare('SELECT * FROM debts ORDER BY created_at DESC, id DESC').all();
    const paymentsStmt = db.prepare(
      'SELECT * FROM payments WHERE debt_id = ? ORDER BY payment_date DESC, created_at DESC, id DESC'
    );

    return sendJson(res, 200, debts.map(d => ({
      ...d,
      payments: paymentsStmt.all(d.id)
    })));
  }

  if (req.method === 'POST' && pathname === '/api/debts/split') {
    const body = await readBody(req);
    const payer = sanitizePersonName(body.payer_name);
    const parsedTotal = parseMoney(body.total_amount);
    const curr = validateCurrency(body.currency);
    const titleText = typeof body.title === 'string' && body.title.trim()
      ? body.title.trim().substring(0, 150)
      : 'Podział rachunku';
    const includePayer = Boolean(body.include_payer);

    if (!payer) return sendJson(res, 400, { error: 'Podaj osobę, która wyłożyła kwotę.' });
    if (!parsedTotal) return sendJson(res, 400, { error: 'Kwota rachunku musi być większa od zera.' });

    let participants = [];
    if (Array.isArray(body.people)) {
      participants = body.people.map(sanitizePersonName).filter(Boolean);
    } else if (typeof body.people === 'string') {
      participants = body.people.split(',').map(sanitizePersonName).filter(Boolean);
    }

    const uniqueMap = new Map();
    for (const p of participants) {
      const lower = p.toLowerCase();
      if (lower !== payer.toLowerCase() && !uniqueMap.has(lower)) {
        uniqueMap.set(lower, p);
      }
    }

    const cleanParticipants = Array.from(uniqueMap.values());
    if (cleanParticipants.length === 0) {
      return sendJson(res, 400, { error: 'Dodaj co najmniej jedną inną osobę do zrzutki.' });
    }
    if (cleanParticipants.length > 50) {
      return sendJson(res, 400, { error: 'Maksymalna liczba uczestników zrzutki to 50.' });
    }

    const divisor = includePayer ? (cleanParticipants.length + 1) : cleanParticipants.length;
    // Liczymy w groszach. Resztę z dzielenia pokrywa płacący (gdy jest wliczony),
    // a w przeciwnym razie rozkładamy ją po groszu na kolejne osoby.
    const totalCents = Math.round(parsedTotal * 100);
    const baseCents = Math.floor(totalCents / divisor);
    const extraCents = includePayer ? 0 : totalCents - baseCents * divisor;
    const amountPerPerson = baseCents / 100;
    if (amountPerPerson <= 0) {
      return sendJson(res, 400, { error: 'Kwota na osobę po podziale jest zbyt mała.' });
    }

    const createdDebts = runInTransaction(() => {
      const insertStmt = db.prepare(`
        INSERT INTO debts (debtor_name, creditor_name, title, amount, remaining_amount, currency, status, on_account)
        VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)
      `);
      const selectStmt = db.prepare('SELECT * FROM debts WHERE id = ?');

      const out = [];
      for (const [i, debtor] of cleanParticipants.entries()) {
        const share = (baseCents + (i < extraCents ? 1 : 0)) / 100;
        const info = insertStmt.run(debtor, payer, titleText, share, share, curr, isMe(payer) ? 1 : 0);
        out.push(selectStmt.get(info.lastInsertRowid));
      }

      // Moja część to zwykły wydatek. Gdy zapłacił ktoś inny, z konta zejdzie dopiero przy oddawaniu.
      const others = out.filter(d => !isMe(d.debtor_name));
      const mine = isMe(payer)
        ? (includePayer ? totalCents - out.reduce((s, d) => s + Math.round(d.amount * 100), 0) : 0)
        : (others.length < out.length ? Math.round(out.find(d => isMe(d.debtor_name)).amount * 100) : 0);
      if (curr === 'PLN' && mine > 0) {
        insertBill(generateId('bill'), sanitizeBillInput({
          name: titleText, amount: mine / 100, category: body.category, frequency: 'once', on_account: isMe(payer) ? 1 : 0
        }), Date.now());
      }
      return out;
    });

    return sendJson(res, 201, {
      message: `Podzielono na ${cleanParticipants.length} osób (po ${amountPerPerson.toFixed(2)} ${curr})`,
      amountPerPerson,
      currency: curr,
      debts: createdDebts
    });
  }

  if (req.method === 'POST' && pathname === '/api/debts') {
    const body = await readBody(req);
    const debtor = sanitizePersonName(body.debtor_name);
    const creditor = sanitizePersonName(body.creditor_name);
    const parsedAmount = parseMoney(body.amount);
    const curr = validateCurrency(body.currency);
    const titleText = typeof body.title === 'string' && body.title.trim()
      ? body.title.trim().substring(0, 150)
      : 'Rozliczenie';

    if (!debtor) return sendJson(res, 400, { error: 'Podaj imię osoby, która wisi.' });
    if (!creditor) return sendJson(res, 400, { error: 'Podaj imię osoby, której należy oddać.' });
    if (debtor.toLowerCase() === creditor.toLowerCase()) {
      return sendJson(res, 400, { error: 'Dłużnik i wierzyciel nie mogą być tą samą osobą.' });
    }
    if (!parsedAmount) {
      return sendJson(res, 400, { error: 'Kwota musi być większa od zera.' });
    }

    const info = db.prepare(`
      INSERT INTO debts (debtor_name, creditor_name, title, amount, remaining_amount, currency, status, on_account)
      VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)
    `).run(debtor, creditor, titleText, parsedAmount, parsedAmount, curr, body.on_account ? 1 : 0);

    const newDebt = db.prepare('SELECT * FROM debts WHERE id = ?').get(info.lastInsertRowid);
    return sendJson(res, 201, { ...newDebt, payments: [] });
  }

  const editDebtMatch = pathname.match(/^\/api\/debts\/(\d+)$/);
  if (req.method === 'PUT' && editDebtMatch) {
    const debtId = parseInt(editDebtMatch[1], 10);
    const existing = db.prepare('SELECT * FROM debts WHERE id = ?').get(debtId);
    if (!existing) return sendJson(res, 404, { error: 'Nie znaleziono rozliczenia.' });

    const body = await readBody(req);
    const debtor = sanitizePersonName(body.debtor_name ?? existing.debtor_name);
    const creditor = sanitizePersonName(body.creditor_name ?? existing.creditor_name);
    const parsedAmount = parseMoney(body.amount ?? existing.amount);
    const curr = validateCurrency(body.currency ?? existing.currency);
    const titleText = typeof body.title === 'string' && body.title.trim()
      ? body.title.trim().substring(0, 150)
      : existing.title;

    if (!debtor || !creditor) {
      return sendJson(res, 400, { error: 'Podaj imiona obu stron rozliczenia.' });
    }
    if (debtor.toLowerCase() === creditor.toLowerCase()) {
      return sendJson(res, 400, { error: 'Dłużnik i wierzyciel nie mogą być tą samą osobą.' });
    }
    if (!parsedAmount) {
      return sendJson(res, 400, { error: 'Kwota musi być większa od zera.' });
    }

    const updated = runInTransaction(() => {
      const paidRow = db.prepare('SELECT COALESCE(SUM(amount), 0) AS paid FROM payments WHERE debt_id = ?').get(debtId);
      const totalPaid = paidRow?.paid || 0;
      const newRemaining = Math.max(0, Math.round((parsedAmount - totalPaid) * 100) / 100);
      let newStatus = 'ACTIVE';
      if (newRemaining <= 0.005) newStatus = 'SETTLED';
      else if (totalPaid > 0.005) newStatus = 'PARTIALLY_PAID';

      db.prepare(`
        UPDATE debts
        SET debtor_name = ?, creditor_name = ?, title = ?, amount = ?, remaining_amount = ?, currency = ?, status = ?, on_account = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(debtor, creditor, titleText, parsedAmount, newRemaining, curr, newStatus, (body.on_account ?? existing.on_account) ? 1 : 0, debtId);

      const row = db.prepare('SELECT * FROM debts WHERE id = ?').get(debtId);
      const payments = db.prepare('SELECT * FROM payments WHERE debt_id = ? ORDER BY payment_date DESC, created_at DESC, id DESC').all(debtId);
      return { ...row, payments };
    });

    return sendJson(res, 200, updated);
  }

  const payMatch = pathname.match(/^\/api\/debts\/(\d+)\/pay$/);
  if (req.method === 'POST' && payMatch) {
    const debtId = parseInt(payMatch[1], 10);
    const body = await readBody(req);
    const debt = db.prepare('SELECT * FROM debts WHERE id = ?').get(debtId);
    if (!debt) return sendJson(res, 404, { error: 'Nie znaleziono rozliczenia.' });
    if (debt.status === 'SETTLED' || debt.remaining_amount <= 0.001) {
      return sendJson(res, 400, { error: 'To rozliczenie jest już spłacone.' });
    }

    const payAmount = parseMoney(body.amount);
    if (!payAmount) return sendJson(res, 400, { error: 'Wprowadź prawidłową kwotę wpłaty.' });
    if (payAmount > debt.remaining_amount + 0.005) {
      return sendJson(res, 400, {
        error: `Kwota (${payAmount.toFixed(2)}) przekracza pozostały dług (${debt.remaining_amount.toFixed(2)} ${debt.currency || 'PLN'}).`
      });
    }

    const payDate = localDateISO();
    const noteText = typeof body.note === 'string' && body.note.trim() ? body.note.trim().substring(0, 100) : 'Spłata';

    const { newRemaining, newStatus } = runInTransaction(() => {
      db.prepare('INSERT INTO payments (debt_id, amount, payment_date, note) VALUES (?, ?, ?, ?)').run(debtId, payAmount, payDate, noteText);
      const rem = Math.max(0, Math.round((debt.remaining_amount - payAmount) * 100) / 100);
      const st = rem <= 0.005 ? 'SETTLED' : 'PARTIALLY_PAID';
      db.prepare('UPDATE debts SET remaining_amount = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(rem, st, debtId);
      return { newRemaining: rem, newStatus: st };
    });

    return sendJson(res, 200, { message: 'Zarejestrowano spłatę', newRemaining, newStatus, amountPaid: payAmount });
  }

  const undoMatch = pathname.match(/^\/api\/debts\/payments\/(\d+)$/);
  if (req.method === 'DELETE' && undoMatch) {
    const paymentId = parseInt(undoMatch[1], 10);
    const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
    if (!payment) return sendJson(res, 404, { error: 'Nie znaleziono wpłaty.' });

    const debt = db.prepare('SELECT * FROM debts WHERE id = ?').get(payment.debt_id);
    if (!debt) return sendJson(res, 404, { error: 'Powiązane rozliczenie nie istnieje.' });

    const { newRemaining, newStatus } = runInTransaction(() => {
      db.prepare('DELETE FROM payments WHERE id = ?').run(paymentId);
      const remainingPayments = db.prepare('SELECT amount FROM payments WHERE debt_id = ?').all(debt.id);
      const totalPaid = remainingPayments.reduce((acc, p) => acc + (p.amount || 0), 0);
      const rem = Math.max(0, Math.round((debt.amount - totalPaid) * 100) / 100);
      let st = 'ACTIVE';
      if (rem <= 0.005) st = 'SETTLED';
      else if (totalPaid > 0.005) st = 'PARTIALLY_PAID';
      db.prepare('UPDATE debts SET remaining_amount = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(rem, st, debt.id);
      return { newRemaining: rem, newStatus: st };
    });

    return sendJson(res, 200, { message: 'Cofnięto wpłatę.', newRemaining, newStatus });
  }

  const deleteDebtMatch = pathname.match(/^\/api\/debts\/(\d+)$/);
  if (req.method === 'DELETE' && deleteDebtMatch) {
    const debtId = parseInt(deleteDebtMatch[1], 10);
    const debt = db.prepare('SELECT * FROM debts WHERE id = ?').get(debtId);
    if (!debt) return sendJson(res, 404, { error: 'Nie znaleziono rozliczenia.' });

    runInTransaction(() => {
      db.prepare('DELETE FROM payments WHERE debt_id = ?').run(debtId);
      db.prepare('DELETE FROM debts WHERE id = ?').run(debtId);
    });
    return sendJson(res, 200, { message: 'Rozliczenie zostało usunięte.' });
  }

  return false;
}

module.exports = { handleDebtRoutes };
