const crypto = require('node:crypto');
const { getStoredPasswordHash, setStoredPasswordHash } = require('./db');

const SESSION_COOKIE = 'myBudget_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_SESSIONS = 50;

const RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_FAILED_ATTEMPTS = 5;

const sessions = new Map(); // token -> expiresAt
const loginAttempts = new Map(); // ip -> { count, resetAt }

function hashPassword(plain) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(String(plain), salt, 64);
  return `scrypt:${salt.toString('hex')}:${derived.toString('hex')}`;
}

function verifyPassword(plain) {
  if (typeof plain !== 'string' || !plain.length || plain.length > 256) return false;

  const envPass = process.env.APP_PASSWORD;
  if (envPass && envPass.length > 0) {
    const a = crypto.createHash('sha256').update(plain).digest();
    const b = crypto.createHash('sha256').update(envPass).digest();
    return crypto.timingSafeEqual(a, b);
  }

  const stored = getStoredPasswordHash();
  if (!stored || !stored.startsWith('scrypt:')) return false;

  const parts = stored.split(':');
  if (parts.length !== 3) return false;
  try {
    const salt = Buffer.from(parts[1], 'hex');
    const expected = Buffer.from(parts[2], 'hex');
    const actual = crypto.scryptSync(plain, salt, expected.length);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function isEnvPasswordActive() {
  return Boolean(process.env.APP_PASSWORD && process.env.APP_PASSWORD.length > 0);
}

function isPasswordConfigured() {
  return isEnvPasswordActive() || Boolean(getStoredPasswordHash());
}

function isLocalRequest(req) {
  const proxyHeaders = [
    'x-forwarded-for',
    'x-forwarded-host',
    'x-forwarded-proto',
    'x-real-ip',
    'cf-connecting-ip',
    'forwarded'
  ];
  for (const h of proxyHeaders) {
    if (req.headers[h]) return false;
  }

  const remote = req.socket?.remoteAddress || '';
  const isLoopbackIp = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  if (!isLoopbackIp) return false;

  const rawHost = String(req.headers.host || '').split(':')[0].toLowerCase();
  return rawHost === 'localhost' || rawHost === '127.0.0.1' || rawHost === '[::1]';
}

function getClientIp(req) {
  // Clients can forge this header, so it is read only behind our own proxy (TRUST_PROXY=1), and only the last address.
  const xff = req.headers['x-forwarded-for'];
  const trusted = process.env.TRUST_PROXY === '1' && typeof xff === 'string' ? xff.split(',').pop().trim() : '';
  const ip = (trusted || req.socket?.remoteAddress || 'unknown').replace(/^::ffff:/, '');
  // A single IPv6 connection has a whole /64 network, so it counts as one client.
  return ip.includes(':') ? ip.split('::')[0].split(':').slice(0, 4).join(':') || ip : ip;
}

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    return { blocked: false };
  }
  if (entry.count >= MAX_FAILED_ATTEMPTS) {
    const retryMinutes = Math.max(1, Math.ceil((entry.resetAt - now) / 60000));
    return { blocked: true, retryMinutes };
  }
  return { blocked: false };
}

function recordFailedAttempt(ip) {
  const now = Date.now();
  if (loginAttempts.size >= 10_000) {
    for (const [key, e] of loginAttempts) if (now > e.resetAt) loginAttempts.delete(key);
  }
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearFailedAttempts(ip) {
  loginAttempts.delete(ip);
}

function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = v;
  }
  return out;
}

function getValidSessionToken(req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  if (!token || typeof token !== 'string' || token.length !== 64) return null;
  const exp = sessions.get(token);
  if (!exp) return null;
  if (Date.now() > exp) {
    sessions.delete(token);
    return null;
  }
  return token;
}

function createSession() {
  const now = Date.now();
  for (const [tok, exp] of sessions.entries()) {
    if (now > exp) sessions.delete(tok);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    sessions.delete(oldest);
  }
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, now + SESSION_TTL_MS);
  return token;
}

function buildCookieHeader(req, token, maxAgeSec) {
  const isHttps = Boolean(req.socket?.encrypted) || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    `Max-Age=${maxAgeSec}`
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function getAuthState(req) {
  const hasPassword = isPasswordConfigured();
  const envManaged = isEnvPasswordActive();
  const local = isLocalRequest(req);
  const hasSession = Boolean(getValidSessionToken(req));

  if (hasPassword) {
    return {
      authenticated: hasSession,
      requiresAuth: true,
      hasPassword: true,
      envManaged,
      lockedRemoteWithoutPassword: false
    };
  }

  if (local) {
    return {
      authenticated: true,
      requiresAuth: false,
      hasPassword: false,
      envManaged: false,
      lockedRemoteWithoutPassword: false
    };
  }

  return {
    authenticated: false,
    requiresAuth: true,
    hasPassword: false,
    envManaged: false,
    lockedRemoteWithoutPassword: true
  };
}

async function handleAuthRoutes(req, res, pathname, helpers) {
  const { sendJson, readBody } = helpers;

  if (req.method === 'GET' && pathname === '/api/auth/status') {
    return sendJson(res, 200, getAuthState(req));
  }

  if (req.method === 'POST' && pathname === '/api/auth/login') {
    if (!isPasswordConfigured()) {
      return sendJson(res, 403, {
        error: 'No password configured. Set the APP_PASSWORD environment variable on the server.'
      });
    }

    // Body first, then the limit: otherwise many parallel requests would bypass the counter.
    const body = await readBody(req, 16_384);
    const ip = getClientIp(req);
    const limit = checkRateLimit(ip);
    if (limit.blocked) {
      return sendJson(res, 429, {
        error: `Too many failed attempts. Try again in about ${limit.retryMinutes} min.`
      });
    }

    const password = typeof body.password === 'string' ? body.password : '';

    if (!verifyPassword(password)) {
      recordFailedAttempt(ip);
      return sendJson(res, 401, { error: 'Incorrect password.' });
    }

    clearFailedAttempts(ip);
    const token = createSession();
    res.setHeader('Set-Cookie', buildCookieHeader(req, token, Math.floor(SESSION_TTL_MS / 1000)));
    return sendJson(res, 200, { success: true });
  }

  if (req.method === 'POST' && pathname === '/api/auth/logout') {
    const token = getValidSessionToken(req);
    if (token) sessions.delete(token);
    res.setHeader('Set-Cookie', buildCookieHeader(req, '', 0));
    return sendJson(res, 200, { success: true });
  }

  if (req.method === 'POST' && pathname === '/api/auth/password') {
    const state = getAuthState(req);
    if (!state.authenticated) {
      return sendJson(res, 401, { error: 'Login required.' });
    }
    if (isEnvPasswordActive()) {
      return sendJson(res, 400, {
        error: 'The password is managed by the APP_PASSWORD environment variable.'
      });
    }

    // Body first, then the limit: otherwise many parallel requests would bypass the counter.
    const body = await readBody(req, 16_384);
    const ip = getClientIp(req);
    const limit = checkRateLimit(ip);
    if (limit.blocked) {
      return sendJson(res, 429, {
        error: `Too many failed attempts. Wait about ${limit.retryMinutes} min.`
      });
    }

    const currentPassword = typeof body.current_password === 'string' ? body.current_password : '';
    const newPassword = typeof body.new_password === 'string' ? body.new_password : '';
    const remove = Boolean(body.remove);

    if (state.hasPassword && !verifyPassword(currentPassword)) {
      recordFailedAttempt(ip);
      return sendJson(res, 401, { error: 'The current password is incorrect.' });
    }

    clearFailedAttempts(ip);

    if (remove) {
      if (!isLocalRequest(req)) {
        return sendJson(res, 400, { error: 'The password cannot be turned off on a remote server.' });
      }
      setStoredPasswordHash('');
      sessions.clear();
      res.setHeader('Set-Cookie', buildCookieHeader(req, '', 0));
      return sendJson(res, 200, { success: true, hasPassword: false, message: 'Local password removed.' });
    }

    if (newPassword.length < 6 || newPassword.length > 200) {
      return sendJson(res, 400, { error: 'The new password must be 6 to 200 characters long.' });
    }

    setStoredPasswordHash(hashPassword(newPassword));
    sessions.clear();
    const token = createSession();
    res.setHeader('Set-Cookie', buildCookieHeader(req, token, Math.floor(SESSION_TTL_MS / 1000)));
    return sendJson(res, 200, { success: true, hasPassword: true, message: 'New password saved.' });
  }

  return false;
}

module.exports = {
  getAuthState,
  handleAuthRoutes
};
