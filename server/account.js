// Konto główne: stan wpisany przez użytkownika + wszystkie ruchy pieniędzy od tamtej chwili.
const { db } = require('./db');
const { localDateISO } = require('./utils');

const pad = n => String(n).padStart(2, '0');
const isMe = name => ['ja', 'me'].includes(String(name || '').toLowerCase());
// SQLite zapisuje czas z dokładnością do sekundy, więc bierzemy jej koniec.
const utc = text => (Date.parse(`${String(text).replace(' ', 'T').replace(/Z$/, '')}Z`) || 0) + 999;
const round = n => Math.round(n * 100) / 100;
const isAuto = b => b.kind === 'income' || b.autopay === 1;
const setSetting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
const addPosting = db.prepare('INSERT OR IGNORE INTO postings (bill_id, period, name, amount, date, created_at) VALUES (?, ?, ?, ?, ?, ?)');
const removePosting = db.prepare('DELETE FROM postings WHERE bill_id = ? AND period = ?');

function getAccount() {
  const get = key => db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;
  const since = Number(get('account_since'));
  return since ? { start: Number(get('account_start')), since } : null;
}

function setAccount(start, since = Date.now()) {
  setSetting.run('account_start', String(start));
  setSetting.run('account_since', String(since));
}

// Stan z chwili wpisania obejmuje już wszystko, co było wcześniej, więc liczą się tylko późniejsze ruchy.
function isAfterStart(account, date, at) {
  const startDate = localDateISO(new Date(account.since));
  return date > startDate || (date === startDate && at >= account.since);
}

const signed = b => (b.kind === 'income' ? b.amount : -b.amount);
const periodOf = (b, month) => (b.frequency === 'yearly' ? month.slice(0, 4) : month);
const currentPeriod = b => periodOf(b, localDateISO().slice(0, 7));

function dueDate(b, period) {
  const [y, m] = (b.frequency === 'yearly' ? `${period}-${pad(b.due_month)}` : period).split('-').map(Number);
  return `${y}-${pad(m)}-${pad(Math.min(b.due_day, new Date(y, m, 0).getDate()))}`;
}

function postPaid(bill, period, date = localDateISO(), at = Date.now()) {
  addPosting.run(bill.id, period, bill.name, signed(bill), date, at);
}

// Opłata dodana już po terminie jest od razu odhaczona. Z konta schodzi tylko, gdy termin był po wpisaniu stanu.
function postIfPassed(bill) {
  const account = getAccount();
  const period = currentPeriod(bill);
  const date = dueDate(bill, period);
  if (account && isAfterStart(account, date, bill.created_at)) postPaid(bill, period, date, bill.created_at);
}

// Wypłata i płatności automatyczne księgują się same, gdy nadejdzie ich dzień.
function postDue() {
  const account = getAccount();
  if (!account) return;
  const today = localDateISO();
  const bills = db.prepare("SELECT * FROM bills WHERE frequency != 'once' AND active = 1 AND (kind = 'income' OR autopay = 1)").all();
  for (const b of bills) {
    const first = localDateISO(new Date(Math.max(account.since, b.created_at))).slice(0, 7);
    const paid = JSON.parse(b.paid_months || '[]');
    for (let d = new Date(`${first}-01T12:00:00`); localDateISO(d) <= today; d.setMonth(d.getMonth() + 1)) {
      const month = localDateISO(d).slice(0, 7);
      if (b.frequency === 'yearly' && Number(month.slice(5)) !== b.due_month) continue;
      const period = periodOf(b, month);
      const date = dueDate(b, period);
      if (date <= today && !paid.includes(period) && isAfterStart(account, date, b.created_at)) postPaid(b, period, date, b.created_at);
    }
  }
}

// Zmiana wpisu poprawia tylko bieżący okres. Wcześniejsze zostają takie, jakie były naprawdę.
function onBillChanged(before, after) {
  if (after.frequency === 'once') {
    if (before.frequency !== 'once') removePosting.run(after.id, currentPeriod(before));
    return;
  }
  if (before.frequency === 'once') {
    if (before.on_account) postPaid(after, periodOf(after, before.due_date.slice(0, 7)), before.due_date, before.created_at);
    return;
  }
  const period = currentPeriod(after);
  const paid = JSON.parse(after.paid_months || '[]').includes(period);
  if (isAuto(after) && !paid && dueDate(after, period) > localDateISO()) removePosting.run(after.id, period);
  else db.prepare('UPDATE postings SET name = ?, amount = ? WHERE bill_id = ? AND period = ?').run(after.name, signed(after), after.id, period);
}

const onBillDeleted = b => removePosting.run(b.id, currentPeriod(b));

function accountEvents() {
  const events = [];
  const add = (type, name, note, amount, at, extra = {}) =>
    events.push({ type, name, note, amount: round(amount), at, date: localDateISO(new Date(at)), on: true, ...extra });

  for (const b of db.prepare("SELECT * FROM bills WHERE frequency = 'once'").all()) {
    add('entry', b.name, b.kind === 'income' ? 'Wpływ' : b.category, signed(b), b.created_at, { id: b.id, date: b.due_date, on: Boolean(b.on_account) });
  }
  for (const p of db.prepare('SELECT * FROM postings').all()) {
    add('fixed', p.name, p.amount > 0 ? 'Stały wpływ' : 'Stała opłata', p.amount, p.created_at, { date: p.date });
  }
  const goals = new Map(db.prepare('SELECT id, name FROM goals').all().map(g => [g.id, g.name]));
  for (const t of db.prepare("SELECT * FROM transactions WHERE category != 'Przeniesienie'").all()) {
    const out = t.type === 'deposit';
    add('savings', out ? 'Odłożone' : 'Wyjęte z oszczędności', goals.get(t.goal_id) || t.note || 'Bez celu', out ? -t.amount : t.amount, t.timestamp);
  }
  // Konto jest w złotych, więc długi w innych walutach go nie ruszają.
  const debts = new Map();
  for (const d of db.prepare("SELECT * FROM debts WHERE currency = 'PLN'").all()) {
    const lent = isMe(d.creditor_name);
    if (!lent && !isMe(d.debtor_name)) continue;
    const person = lent ? d.debtor_name : d.creditor_name;
    debts.set(d.id, { lent, person, title: d.title });
    if (d.on_account) add('debt', `${lent ? 'Pożyczone dla' : 'Pożyczone od'}: ${person}`, d.title, lent ? -d.amount : d.amount, utc(d.created_at));
  }
  for (const p of db.prepare('SELECT * FROM payments').all()) {
    const d = debts.get(p.debt_id);
    if (d) add('debt', `${d.lent ? 'Oddane przez' : 'Oddane dla'}: ${d.person}`, d.title, d.lent ? p.amount : -p.amount, utc(p.created_at));
  }
  return events.sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at);
}

function accountView() {
  postDue();
  const account = getAccount();
  const events = accountEvents();
  const today = localDateISO();
  const counted = account ? events.filter(e => e.on && e.date <= today && isAfterStart(account, e.date, e.at)) : [];
  return { balance: account ? round(counted.reduce((s, e) => s + e.amount, account.start)) : null, events };
}

module.exports = { isMe, getAccount, setAccount, postPaid, postIfPassed, removePosting, onBillChanged, onBillDeleted, accountView };
