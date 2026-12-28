const fs = require('node:fs');
const crypto = require('node:crypto');

const MAX_AMOUNT = 1_000_000_000;
const ALLOWED_CURRENCIES = ['PLN', 'EUR', 'USD', 'GBP', 'CHF', 'CZK', 'NOK'];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

function localDateISO(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function safeDecode(str) {
  try {
    return decodeURIComponent(str);
  } catch {
    return '';
  }
}

function generateId(prefix) {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

function sanitizeId(raw, prefix) {
  if (typeof raw === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(raw)) {
    return raw;
  }
  return generateId(prefix);
}

function parseMoney(val, allowZero = false) {
  const num = typeof val === 'number' ? val : parseFloat(String(val ?? '').replace(',', '.'));
  if (!Number.isFinite(num) || num < 0) return null;
  const rounded = Math.round(num * 100) / 100;
  if ((!allowZero && rounded <= 0) || rounded > MAX_AMOUNT) return null;
  return rounded;
}

function parseDate(val) {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val) ? val : '';
}

function validateCurrency(curr) {
  if (!curr || typeof curr !== 'string') return 'PLN';
  const upper = curr.trim().toUpperCase();
  return ALLOWED_CURRENCIES.includes(upper) ? upper : 'PLN';
}

function sanitizePersonName(name) {
  if (typeof name !== 'string') return '';
  const clean = name.trim().replace(/\s+/g, ' ').substring(0, 60);
  // The Polish version called the user "Ja".
  return clean.toLowerCase() === 'ja' ? 'Me' : clean;
}

module.exports = {
  MAX_AMOUNT,
  ALLOWED_CURRENCIES,
  HttpError,
  loadEnvFile,
  localDateISO,
  safeDecode,
  generateId,
  sanitizeId,
  parseMoney,
  parseDate,
  validateCurrency,
  sanitizePersonName
};
