const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { localDateISO } = require('./utils');

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '..', 'data');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'finance.db');
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

const VALID_CATEGORIES = [
  'Jedzenie',
  'Zdrowie',
  'Ubrania',
  'Rozrywka',
  'Dom i rachunki',
  'Zakupy',
  'Internet i telefon',
  'Subskrypcje',
  'Auto',
  'Kredyty i ubezpieczenia',
  'Inne'
];

const BUDGET_KEYS = ['living_budget', 'savings_goal'];

function normalizeCategory(raw) {
  const s = String(raw || '').trim().toLowerCase();
  const exact = VALID_CATEGORIES.find(c => c.toLowerCase() === s);
  if (exact) return exact;

  if (['sklep', 'spożywcze', 'spozywcze'].includes(s)) return 'Jedzenie';
  if (['czynsz', 'mieszkanie', 'dom', 'prąd', 'prad', 'woda', 'gaz', 'ogrzewanie', 'media', 'śmieci', 'smieci', 'rent', 'electricity', 'water', 'gas', 'heating', 'garbage'].includes(s)) return 'Dom i rachunki';
  if (['internet', 'telefon', 'telekomunikacja', 'phone'].includes(s)) return 'Internet i telefon';
  if (['subskrypcja', 'subskrypcje', 'muzyka', 'chmura', 'subscription'].includes(s)) return 'Subskrypcje';
  if (['auto', 'samochód', 'samochod', 'paliwo'].includes(s)) return 'Auto';
  if (['kredyt', 'raty', 'ubezpieczenie', 'loan', 'insurance'].includes(s)) return 'Kredyty i ubezpieczenia';
  return 'Inne';
}

db.exec(`
  CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('deposit', 'withdraw')),
    amount REAL NOT NULL CHECK (amount > 0),
    note TEXT DEFAULT '',
    category TEXT DEFAULT 'Inne',
    timestamp INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS bills (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    amount REAL NOT NULL,
    category TEXT NOT NULL DEFAULT 'Dom i rachunki',
    due_day INTEGER NOT NULL DEFAULT 15,
    due_month INTEGER DEFAULT NULL,
    due_date TEXT DEFAULT '',
    frequency TEXT DEFAULT 'monthly',
    active INTEGER DEFAULT 1,
    paid_months TEXT DEFAULT '[]',
    priority TEXT DEFAULT 'medium',
    recipient_name TEXT DEFAULT '',
    account_number TEXT DEFAULT '',
    payment_reference TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    meter_reading TEXT DEFAULT '',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS goals (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT DEFAULT '🎯',
    target_amount REAL NOT NULL CHECK (target_amount > 0),
    current_amount REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS debts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    debtor_name TEXT NOT NULL,
    creditor_name TEXT NOT NULL,
    title TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount > 0),
    remaining_amount REAL NOT NULL CHECK (remaining_amount >= 0),
    currency TEXT NOT NULL DEFAULT 'PLN',
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PARTIALLY_PAID', 'SETTLED')),
    notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    debt_id INTEGER NOT NULL,
    amount REAL NOT NULL CHECK (amount > 0),
    payment_date TEXT NOT NULL,
    note TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (debt_id) REFERENCES debts(id) ON DELETE CASCADE
  );
`);

function cleanupAndMigrateSchema() {
  const cols = db.prepare('PRAGMA table_info(bills)').all().map(c => c.name);
  const needed = [
    ['due_month', 'INTEGER DEFAULT NULL'],
    ['due_date', "TEXT DEFAULT ''"],
    ['active', 'INTEGER DEFAULT 1'],
    ['priority', "TEXT DEFAULT 'medium'"],
    ['recipient_name', "TEXT DEFAULT ''"],
    ['account_number', "TEXT DEFAULT ''"],
    ['payment_reference', "TEXT DEFAULT ''"],
    ['notes', "TEXT DEFAULT ''"],
    ['meter_reading', "TEXT DEFAULT ''"],
    ['autopay', 'INTEGER DEFAULT 0'],
    ['kind', "TEXT DEFAULT 'expense'"],
    ['on_account', 'INTEGER DEFAULT 1']
  ];
  for (const [colName, colDef] of needed) {
    if (!cols.includes(colName)) {
      db.exec(`ALTER TABLE bills ADD COLUMN ${colName} ${colDef};`);
    }
  }

  const hasColumn = (table, name) => db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === name);
  if (!hasColumn('transactions', 'goal_id')) db.exec('ALTER TABLE transactions ADD COLUMN goal_id TEXT DEFAULT NULL;');
  // Długi sprzed konta głównego nie zmieniają jego stanu (0), nowe decydują same.
  if (!hasColumn('debts', 'on_account')) db.exec('ALTER TABLE debts ADD COLUMN on_account INTEGER DEFAULT 0;');
  db.exec(`CREATE TABLE IF NOT EXISTS postings (
    bill_id TEXT NOT NULL, period TEXT NOT NULL, name TEXT NOT NULL, amount REAL NOT NULL, date TEXT NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY (bill_id, period)
  );`);
  if (!hasColumn('goals', 'target_date')) db.exec("ALTER TABLE goals ADD COLUMN target_date TEXT DEFAULT '';");

  db.exec(`
    DROP TABLE IF EXISTS subscriptions;
    DROP TABLE IF EXISTS periodic_expenses;
    DROP TABLE IF EXISTS contacts;
    DROP TABLE IF EXISTS activity_logs;
    DELETE FROM settings WHERE key IN ('enabled_modules', 'unified_bills_v1');
  `);
}

cleanupAndMigrateSchema();

// Dawniej zarobki były jedną liczbą w ustawieniach. Teraz to zwykły wpływ co miesiąc.
function migrateIncome() {
  const old = Number(db.prepare("SELECT value FROM settings WHERE key = 'monthly_income'").get()?.value);
  db.prepare("DELETE FROM settings WHERE key = 'monthly_income'").run();
  const exists = db.prepare("SELECT 1 FROM bills WHERE kind = 'income' AND frequency = 'monthly'").get();
  if (!(old > 0) || exists) return;
  db.prepare("INSERT INTO bills (id, name, amount, category, due_day, kind, created_at) VALUES ('income_wyplata', 'Wypłata', ?, 'Inne', 10, 'income', 0)").run(old);
}

migrateIncome();

function getSettingsMap() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const map = { living_budget: 0, savings_goal: 0 };
  for (const r of rows) {
    if (!BUDGET_KEYS.includes(r.key)) continue;
    const num = parseFloat(r.value);
    if (Number.isFinite(num) && num >= 0) map[r.key] = num;
  }
  return map;
}

function getStoredPasswordHash() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'auth_password_hash'").get();
  return row ? row.value : '';
}

function setStoredPasswordHash(hash) {
  if (!hash) {
    db.prepare("DELETE FROM settings WHERE key = 'auth_password_hash'").run();
  } else {
    db.prepare("INSERT INTO settings (key, value) VALUES ('auth_password_hash', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(hash);
  }
}

function runInTransaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

// Jedna kopia bazy dziennie w data/kopie, trzymamy 14 ostatnich.
function backupDaily() {
  const dir = path.join(DATA_DIR, 'kopie');
  const file = path.join(dir, `skarbonka-${localDateISO()}.db`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(file)) db.prepare('VACUUM INTO ?').run(file);
    const copies = fs.readdirSync(dir).filter(f => /^(skarbonka|bilans)-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort((a, b) => a.slice(-13).localeCompare(b.slice(-13)));
    for (const old of copies.slice(0, -14)) fs.unlinkSync(path.join(dir, old));
  } catch (err) {
    console.error('Nie udało się zrobić kopii bazy:', err.message);
  }
}

function closeDb() {
  if (db.isOpen) db.close();
}

module.exports = {
  db,
  DB_PATH,
  VALID_CATEGORIES,
  BUDGET_KEYS,
  migrateIncome,
  normalizeCategory,
  getSettingsMap,
  getStoredPasswordHash,
  setStoredPasswordHash,
  runInTransaction,
  backupDaily,
  closeDb
};
