const { db, BUDGET_KEYS, OLD_TITLES, migrateIncome, translateOldData, sanitizeLimits, getSettingsMap, runInTransaction } = require('../db');
const { MAX_AMOUNT, ALLOWED_CURRENCIES, localDateISO, generateId, sanitizeId, parseMoney, parseDate, sanitizePersonName } = require('../utils');
const { selectAllBills, insertBill, updateBill, sanitizeBillInput } = require('./bills');
const { selectAllTransactions, selectAllGoals } = require('./piggy');
const { getAccount, setAccount, accountView } = require('../account');

const upsertSetting = db.prepare(
  'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
);

async function handleSystemRoutes(req, res, pathname, helpers) {
  const { sendJson, readBody } = helpers;

  if (req.method === 'GET' && pathname === '/api/all-data') {
    return sendJson(res, 200, {
      account: accountView(),
      transactions: selectAllTransactions.all(),
      bills: selectAllBills.all(),
      goals: selectAllGoals.all(),
      settings: getSettingsMap()
    });
  }

  if (req.method === 'POST' && pathname === '/api/account') {
    const { balance } = await readBody(req);
    const num = Number(String(balance ?? '').trim().replace(',', '.') || NaN);
    if (!Number.isFinite(num) || Math.abs(num) > MAX_AMOUNT) return sendJson(res, 400, { error: 'Enter your account balance.' });
    setAccount(Math.round(num * 100) / 100);
    return sendJson(res, 200, { success: true });
  }

  if (req.method === 'POST' && pathname === '/api/settings') {
    const payload = await readBody(req);
    if (payload.category_limits !== undefined) {
      const limits = sanitizeLimits(payload.category_limits);
      if (!limits) return sendJson(res, 400, { error: 'Limits must be valid numbers (>= 0).' });
      upsertSetting.run('category_limits', JSON.stringify(limits));
    }
    for (const [key, value] of Object.entries(payload)) {
      if (!BUDGET_KEYS.includes(key)) continue;
      const num = parseMoney(value, true);
      if (num === null) {
        return sendJson(res, 400, { error: 'Budget values must be valid numbers (>= 0).' });
      }
      upsertSetting.run(key, String(num));
    }
    return sendJson(res, 200, { success: true, settings: getSettingsMap() });
  }

  if (req.method === 'GET' && pathname === '/api/backup') {
    const debts = db.prepare('SELECT * FROM debts ORDER BY id ASC').all();
    const payments = db.prepare('SELECT * FROM payments ORDER BY id ASC').all();
    return sendJson(res, 200, {
      app: 'myBudget',
      version: '4.0',
      exported_at: new Date().toISOString(),
      transactions: selectAllTransactions.all(),
      bills: selectAllBills.all(),
      goals: selectAllGoals.all(),
      settings: getSettingsMap(),
      debts,
      payments,
      account: getAccount(),
      postings: db.prepare('SELECT * FROM postings').all()
    });
  }

  if (req.method === 'POST' && pathname === '/api/backup/import') {
    const payload = await readBody(req, 5_000_000);

    if (Array.isArray(payload)) {
      const imported = runInTransaction(() => {
        let count = 0;
        const now = Date.now();
        for (const item of payload.slice(0, 5000)) {
          if (!item || (!item.title && !item.name)) continue;
          const id = generateId('bill_imp');
          let dueDay = 15;
          const paidMonths = [];
          if (typeof item.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.dueDate)) {
            dueDay = parseInt(item.dueDate.split('-')[2], 10) || 15;
            if (item.isPaid) paidMonths.push(item.dueDate.slice(0, 7));
          }
          const b = sanitizeBillInput({
            name: item.title || item.name,
            amount: item.amount,
            category: item.category,
            due_day: dueDay,
            frequency: item.frequency === 'yearly' ? 'yearly' : 'monthly',
            paid_months: paidMonths,
            priority: item.priority,
            recipient_name: item.recipientName || item.recipient_name,
            account_number: item.accountNumber || item.account_number,
            payment_reference: item.paymentReference || item.payment_reference,
            notes: item.notes,
            meter_reading: item.meterReading || item.meter_reading
          });
          if (b.amount <= 0) continue;
          insertBill(id, b, now);
          count++;
        }
        return count;
      });
      return sendJson(res, 200, { success: true, message: `Imported bills: ${imported}.` });
    }

    if (!payload || typeof payload !== 'object') {
      return sendJson(res, 400, { error: 'Invalid backup file format.' });
    }

    const counts = runInTransaction(() => {
      let countBills = 0;
      let countGoals = 0;
      let countDebts = 0;

      if (Array.isArray(payload.bills)) {
        for (const item of payload.bills.slice(0, 5000)) {
          if (!item || typeof item !== 'object') continue;
          const id = sanitizeId(item.id, 'bill');
          const b = sanitizeBillInput(item);
          if (b.amount <= 0) continue;
          const existing = db.prepare('SELECT id FROM bills WHERE id = ?').get(id);
          if (existing) {
            updateBill(id, b);
          } else {
            const createdAt = Number.isFinite(Number(item.created_at)) ? Number(item.created_at) : Date.now();
            insertBill(id, b, createdAt);
          }
          countBills++;
        }
      }

      if (Array.isArray(payload.transactions)) {
        const insTx = db.prepare(
          'INSERT OR REPLACE INTO transactions (id, type, amount, note, category, timestamp, goal_id) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        for (const tx of payload.transactions.slice(0, 10000)) {
          if (!tx || typeof tx !== 'object') continue;
          const amt = parseMoney(tx.amount);
          if (!amt) continue;
          const id = sanitizeId(tx.id, 'tx');
          const type = tx.type === 'withdraw' ? 'withdraw' : 'deposit';
          const note = String(tx.note || '').trim().substring(0, 100);
          const cat = String(tx.category || 'Other').trim().substring(0, 50) || 'Other';
          const ts = Number.isFinite(Number(tx.timestamp)) ? Number(tx.timestamp) : Date.now();
          insTx.run(id, type, amt, note, cat, ts, tx.goal_id ? sanitizeId(tx.goal_id, 'goal') : null);
        }
      }

      if (Array.isArray(payload.goals)) {
        const upsertGoal = db.prepare(`
          INSERT INTO goals (id, name, icon, target_amount, current_amount, created_at, target_date)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            icon = excluded.icon,
            target_amount = excluded.target_amount,
            current_amount = excluded.current_amount,
            target_date = excluded.target_date
        `);
        for (const g of payload.goals.slice(0, 1000)) {
          if (!g || typeof g !== 'object') continue;
          const target = parseMoney(g.target_amount);
          if (!target) continue;
          const id = sanitizeId(g.id, 'goal');
          const name = String(g.name || 'Goal').trim().substring(0, 100) || 'Goal';
          const icon = String(g.icon || '🎯').trim().substring(0, 8) || '🎯';
          const cur = parseMoney(g.current_amount, true) ?? 0;
          const createdAt = Number.isFinite(Number(g.created_at)) ? Number(g.created_at) : Date.now();
          upsertGoal.run(id, name, icon, target, cur, createdAt, parseDate(g.target_date));
          countGoals++;
        }
      }

      if (Array.isArray(payload.debts) && payload.debts.length > 0) {
        const insDebt = db.prepare(`
          INSERT INTO debts (debtor_name, creditor_name, title, amount, remaining_amount, currency, status, created_at, on_account)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const insPay = db.prepare(`
          INSERT INTO payments (debt_id, amount, payment_date, note, created_at)
          VALUES (?, ?, ?, ?, ?)
        `);
        const oldToNewDebtId = new Map();

        for (const d of payload.debts.slice(0, 5000)) {
          if (!d || typeof d !== 'object') continue;
          const debtor = sanitizePersonName(d.debtor_name);
          const creditor = sanitizePersonName(d.creditor_name);
          const amount = parseMoney(d.amount);
          if (!debtor || !creditor || !amount) continue;
          const rem = Math.min(amount, parseMoney(d.remaining_amount, true) ?? amount);
          const rawTitle = String(d.title || '').trim().substring(0, 150) || 'Debt';
          const title = OLD_TITLES[rawTitle] ?? rawTitle;
          const curr = ALLOWED_CURRENCIES.includes(String(d.currency || '').toUpperCase())
            ? String(d.currency).toUpperCase()
            : 'PLN';
          const status = ['ACTIVE', 'PARTIALLY_PAID', 'SETTLED'].includes(d.status)
            ? d.status
            : (rem <= 0.005 ? 'SETTLED' : 'ACTIVE');

          const createdAt = typeof d.created_at === 'string' && d.created_at ? d.created_at.substring(0, 32) : null;
          const dup = createdAt
            ? db.prepare('SELECT id FROM debts WHERE debtor_name = ? AND creditor_name = ? AND title = ? AND amount = ? AND created_at = ?')
                .get(debtor, creditor, title, amount, createdAt)
            : null;
          if (dup) continue;

          const info = insDebt.run(
            debtor,
            creditor,
            title,
            amount,
            rem,
            curr,
            status,
            createdAt || new Date().toISOString().replace('T', ' ').slice(0, 19),
            d.on_account ? 1 : 0
          );
          if (d.id !== undefined) {
            oldToNewDebtId.set(d.id, info.lastInsertRowid);
          }
          countDebts++;
        }

        if (Array.isArray(payload.payments)) {
          for (const p of payload.payments.slice(0, 10000)) {
            if (!p || typeof p !== 'object') continue;
            const mappedDebtId = oldToNewDebtId.get(p.debt_id);
            const amt = parseMoney(p.amount);
            if (!mappedDebtId || !amt) continue;
            const pDate = typeof p.payment_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.payment_date)
              ? p.payment_date
              : localDateISO();
            const note = String(p.note || 'Repayment').trim().substring(0, 100);
            insPay.run(mappedDebtId, amt, pDate, note, typeof p.created_at === 'string' ? p.created_at.substring(0, 32) : `${pDate} 12:00:00`);
          }
        }
      }

      if (payload.settings && typeof payload.settings === 'object') {
        const limits = payload.settings.category_limits && sanitizeLimits(payload.settings.category_limits);
        if (limits) upsertSetting.run('category_limits', JSON.stringify(limits));
        for (const [k, v] of Object.entries(payload.settings)) {
          if (!BUDGET_KEYS.includes(k) && k !== 'monthly_income') continue; // monthly_income: backups from version 3
          const num = parseMoney(v, true);
          if (num !== null) upsertSetting.run(k, String(num));
        }
      }

      migrateIncome();
      translateOldData();

      if (Array.isArray(payload.postings)) {
        const insPosting = db.prepare('INSERT OR REPLACE INTO postings (bill_id, period, name, amount, date, created_at) VALUES (?, ?, ?, ?, ?, ?)');
        for (const p of payload.postings.slice(0, 20000)) {
          if (!p || !/^\d{4}(-\d{2})?$/.test(p.period) || !parseDate(p.date) || !Number.isFinite(p.amount) || !Number.isFinite(p.created_at)) continue;
          insPosting.run(sanitizeId(p.bill_id, 'bill'), p.period, String(p.name || 'Bill').substring(0, 120), p.amount, p.date, p.created_at);
        }
      }
      if (Number.isFinite(payload.account?.start) && payload.account.since > 0) setAccount(payload.account.start, payload.account.since);

      return { countBills, countGoals, countDebts };
    });

    return sendJson(res, 200, {
      success: true,
      message: `Data restored (bills: ${counts.countBills}, goals: ${counts.countGoals}, debts: ${counts.countDebts}).`
    });
  }

  return false;
}

module.exports = { handleSystemRoutes };
