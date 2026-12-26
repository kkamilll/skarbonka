const { db, normalizeCategory } = require('../db');
const { localDateISO, safeDecode, generateId, parseMoney } = require('../utils');
const account = require('../account');

const selectAllBills = db.prepare(
  'SELECT * FROM bills ORDER BY frequency ASC, COALESCE(due_month, 0) ASC, due_day ASC, created_at DESC'
);
const BILL_COLUMNS = [
  'kind',
  'on_account',
  'name', 'amount', 'category', 'due_day', 'due_month', 'due_date', 'frequency', 'active', 'autopay', 'paid_months',
  'priority', 'recipient_name', 'account_number', 'payment_reference', 'notes', 'meter_reading'
];
const insertStmt = db.prepare(
  `INSERT INTO bills (id, created_at, ${BILL_COLUMNS.join(', ')}) VALUES (?, ?, ${BILL_COLUMNS.map(() => '?').join(', ')})`
);
const updateStmt = db.prepare(`UPDATE bills SET ${BILL_COLUMNS.map(c => `${c} = ?`).join(', ')} WHERE id = ?`);

function insertBill(id, bill, createdAt) {
  insertStmt.run(id, createdAt, ...BILL_COLUMNS.map(c => bill[c]));
}

function updateBill(id, bill) {
  updateStmt.run(...BILL_COLUMNS.map(c => bill[c]), id);
}

const deleteBill = db.prepare('DELETE FROM bills WHERE id = ?');

function sanitizePaidMonths(raw) {
  let arr = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = [];
    }
  }
  const clean = arr
    .filter(x => typeof x === 'string' && /^\d{4}(-\d{2})?$/.test(x))
    .slice(0, 240);
  return JSON.stringify(Array.from(new Set(clean)));
}

function sanitizeBillInput(data) {
  const name = String(data.name || data.title || 'Nowa opłata').trim().substring(0, 120) || 'Nowa opłata';
  const amount = parseMoney(data.amount, true) ?? 0;
  const category = normalizeCategory(data.category);
  const frequency = ['once', 'monthly', 'yearly'].includes(data.frequency) ? data.frequency : 'monthly';
  const todayStr = localDateISO();
  const due_date = frequency === 'once'
    ? (typeof data.due_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.due_date) ? data.due_date : todayStr)
    : '';
  let due_day = Math.min(31, Math.max(1, parseInt(data.due_day, 10) || 15));
  if (frequency === 'once' && due_date) {
    due_day = Math.min(31, Math.max(1, parseInt(due_date.split('-')[2], 10) || due_day));
  }
  const due_month = frequency === 'yearly'
    ? Math.min(12, Math.max(1, parseInt(data.due_month, 10) || (new Date().getMonth() + 1)))
    : null;
  const active = data.active === false || data.active === 0 ? 0 : 1;
  const autopay = frequency !== 'once' && Number(data.autopay) === 1 ? 1 : 0;
  const paid_months = sanitizePaidMonths(data.paid_months);
  const priority = ['low', 'medium', 'high'].includes(data.priority) ? data.priority : 'medium';
  const recipient_name = String(data.recipient_name || '').trim().substring(0, 120);
  const account_number = String(data.account_number || '').trim().substring(0, 64);
  const payment_reference = String(data.payment_reference || '').trim().substring(0, 140);
  const notes = String(data.notes || '').trim().substring(0, 300);
  const meterRaw = typeof data.meter_reading === 'string'
    ? data.meter_reading
    : (data.meter_reading ? JSON.stringify(data.meter_reading) : '');
  const meter_reading = meterRaw.substring(0, 500);

  const kind = data.kind === 'income' ? 'income' : 'expense';

  const on_account = data.on_account === 0 ? 0 : 1;

  return {
    kind,
    on_account,
    name,
    amount,
    category,
    due_day,
    due_month,
    due_date,
    frequency,
    active,
    autopay,
    paid_months,
    priority,
    recipient_name,
    account_number,
    payment_reference,
    notes,
    meter_reading
  };
}

async function handleBillRoutes(req, res, pathname, helpers) {
  const { sendJson, readBody } = helpers;

  if (req.method === 'GET' && pathname === '/api/bills') {
    return sendJson(res, 200, selectAllBills.all());
  }

  if (req.method === 'POST' && pathname === '/api/bills') {
    const data = await readBody(req);
    const id = generateId('bill');
    const b = sanitizeBillInput(data);
    if (b.amount <= 0) {
      return sendJson(res, 400, { error: 'Kwota musi być większa od zera.' });
    }
    const created_at = Date.now();

    insertBill(id, b, created_at);
    if (b.frequency !== 'once' && b.kind === 'expense' && b.paid_months !== '[]') account.postIfPassed({ id, ...b, created_at });
    return sendJson(res, 201, { id, ...b, created_at });
  }

  if (req.method === 'POST' && /^\/api\/bills\/[^/]+\/toggle-paid$/.test(pathname)) {
    const id = safeDecode(pathname.split('/')[3]);
    const payload = await readBody(req);
    const now = new Date();
    const row = db.prepare('SELECT * FROM bills WHERE id = ?').get(id);
    if (!row) return sendJson(res, 404, { error: 'Nie znaleziono opłaty.' });

    const rawPeriod = typeof payload.month === 'string' && /^\d{4}(-\d{2})?$/.test(payload.month)
      ? payload.month
      : null;
    const periodKey = rawPeriod || (row.frequency === 'yearly'
      ? String(now.getFullYear())
      : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);

    let paidArr = [];
    try { paidArr = JSON.parse(row.paid_months || '[]'); } catch { paidArr = []; }
    if (!Array.isArray(paidArr)) paidArr = [];

    if (paidArr.includes(periodKey)) {
      paidArr = paidArr.filter(m => m !== periodKey);
    } else {
      paidArr.push(periodKey);
    }

    const updatedJson = sanitizePaidMonths(paidArr);
    db.prepare('UPDATE bills SET paid_months = ? WHERE id = ?').run(updatedJson, id);
    if (paidArr.includes(periodKey)) account.postPaid(row, periodKey);
    else account.removePosting.run(id, periodKey);
    return sendJson(res, 200, { success: true, id, paid_months: updatedJson, isPaid: paidArr.includes(periodKey) });
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/bills/')) {
    const id = safeDecode(pathname.replace('/api/bills/', ''));
    const existing = db.prepare('SELECT * FROM bills WHERE id = ?').get(id);
    if (!existing) return sendJson(res, 404, { error: 'Nie znaleziono opłaty.' });

    const data = await readBody(req);
    const b = sanitizeBillInput({
      ...existing,
      ...data,
      paid_months: data.paid_months !== undefined ? data.paid_months : existing.paid_months
    });
    if (b.amount <= 0) {
      return sendJson(res, 400, { error: 'Kwota musi być większa od zera.' });
    }

    updateBill(id, b);
    account.onBillChanged(existing, { ...existing, ...b });
    return sendJson(res, 200, { success: true, id, ...b });
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/bills/')) {
    const id = safeDecode(pathname.replace('/api/bills/', ''));
    const existing = db.prepare('SELECT * FROM bills WHERE id = ?').get(id);
    if (existing) account.onBillDeleted(existing);
    deleteBill.run(id);
    return sendJson(res, 200, { success: true, id });
  }

  return false;
}

module.exports = {
  selectAllBills,
  insertBill,
  updateBill,
  sanitizeBillInput,
  handleBillRoutes
};
