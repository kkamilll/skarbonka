const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const { address, reqJson } = require('./helpers');

function sendRawPath(rawPath) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port: address.port }, () => {
      socket.write(`GET ${rawPath} HTTP/1.1\r\nHost: 127.0.0.1:${address.port}\r\nConnection: close\r\n\r\n`);
    });
    let raw = '';
    socket.setEncoding('utf8');
    socket.on('data', chunk => { raw += chunk; });
    socket.on('end', () => {
      const statusLine = raw.split('\r\n')[0] || '';
      const code = parseInt(statusLine.split(' ')[1], 10);
      resolve({ code, raw });
    });
    socket.on('error', reject);
  });
}

// Nagłówki idą od razu, treść dopiero po chwili, gdy wszystkie żądania są już otwarte.
function slowLogin(password) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ password });
    const req = http.request(`${address.url}/api/auth/login`, {
      method: 'POST', agent: false,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Skarbonka', 'Content-Length': body.length }
    }, res => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.flushHeaders();
    setTimeout(() => req.end(body), 200);
  });
}

describe('Bezpieczeństwo', () => {
  it('udostępnia endpoint healthcheck oraz nagłówki bezpieczeństwa', async () => {
    const res = await reqJson('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.status, 'ok');
    assert.equal(res.data.app, 'Skarbonka');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.match(res.headers.get('content-security-policy') || '', /script-src 'self'/);
  });

  it('blokuje próby Path Traversal i uszkodzone adresy URL', async () => {
    const traversalWin = await sendRawPath('/..%5cdata%5cfinance.db');
    assert.ok([403, 404].includes(traversalWin.code));
    assert.ok(!traversalWin.raw.includes('SQLite format'));

    const traversalUnix = await sendRawPath('/../package.json');
    assert.ok([403, 404].includes(traversalUnix.code));
    assert.ok(!traversalUnix.raw.includes('"name": "skarbonka"'));

    const malformed = await sendRawPath('/%E0%A4%A');
    assert.equal(malformed.code, 400);
  });

  it('blokuje żądania modyfikujące bez nagłówka CSRF lub z obcego Origin', async () => {
    const noHeader = await fetch(`${address.url}/api/bills`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test', amount: 50 })
    });
    assert.equal(noHeader.status, 403);

    const evilOrigin = await reqJson('/api/bills', {
      method: 'POST',
      headers: { Origin: 'https://evil.example.com' },
      body: { name: 'Test', amount: 50 }
    });
    assert.equal(evilOrigin.status, 403);
  });

  it('blokuje zdalny dostęp (hosting/proxy) gdy nie ustawiono hasła (fail-closed)', async () => {
    const remoteRes = await reqJson('/api/all-data', {
      headers: { 'X-Forwarded-For': '203.0.113.10' }
    });
    assert.equal(remoteRes.status, 403);
    assert.equal(remoteRes.data.lockedRemoteWithoutPassword, true);
  });

  it('obsługuje pełny cykl ustawienia hasła, logowania sesją HttpOnly i wyłączenia hasła', async () => {
    const setPw = await reqJson('/api/auth/password', {
      method: 'POST',
      body: { new_password: 'SuperTajneHaslo123' }
    });
    assert.equal(setPw.status, 200);

    // Bez ciasteczka sesji dostęp do danych jest teraz zablokowany (401)
    const unauth = await reqJson('/api/all-data');
    assert.equal(unauth.status, 401);

    // Konto główne i kopia danych też są za hasłem
    assert.equal((await reqJson('/api/account', { method: 'POST', body: { balance: 1 } })).status, 401);
    assert.equal((await reqJson('/api/backup')).status, 401);
    assert.equal((await reqJson('/api/backup/import', { method: 'POST', body: {} })).status, 401);

    // Błędne hasło -> 401
    const badLogin = await reqJson('/api/auth/login', {
      method: 'POST',
      body: { password: 'zle' }
    });
    assert.equal(badLogin.status, 401);

    // Poprawne logowanie -> otrzymujemy ciasteczko HttpOnly; SameSite=Strict
    const okLogin = await reqJson('/api/auth/login', {
      method: 'POST',
      body: { password: 'SuperTajneHaslo123' }
    });
    assert.equal(okLogin.status, 200);
    const setCookie = okLogin.headers.get('set-cookie') || '';
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Strict/);
    const sessionCookie = setCookie.split(';')[0];

    const authedData = await reqJson('/api/all-data', { cookie: sessionCookie });
    assert.equal(authedData.status, 200);

    // Wyłączenie hasła lokalnego
    const removePw = await reqJson('/api/auth/password', {
      method: 'POST',
      cookie: sessionCookie,
      body: { current_password: 'SuperTajneHaslo123', remove: true }
    });
    assert.equal(removePw.status, 200);
    assert.equal(removePw.data.hasPassword, false);
  });

  it('nie pozwala ominąć limitu prób logowania', async () => {
    process.env.APP_PASSWORD = 'HasloNaSerwerze1';
    const login = (password, forwarded) => reqJson('/api/auth/login', {
      method: 'POST', body: { password }, headers: { 'X-Forwarded-For': forwarded }
    }).then(r => r.status);
    try {
      // Wiele prób naraz
      const parallel = await Promise.all(Array.from({ length: 12 }, () => slowLogin('zle')));
      assert.equal(parallel.filter(s => s === 401).length, 5);
      assert.equal(parallel.filter(s => s === 429).length, 7);

      // Zmyślony adres w nagłówku
      assert.equal(await login('zle', '203.0.113.1'), 429);

      // Za własnym proxy liczy się ostatni adres, a nie te dopisane przez klienta
      process.env.TRUST_PROXY = '1';
      const attempts = [];
      for (let i = 0; i < 6; i++) attempts.push(await login('zle', `1.2.3.${i}, 203.0.113.7`));
      assert.deepEqual(attempts, [401, 401, 401, 401, 401, 429]);

      // Adresy IPv6 z jednej sieci to jeden klient
      for (let i = 1; i <= 5; i++) await login('zle', `2001:db8:1:2::${i}`);
      assert.equal(await login('zle', '2001:db8:1:2:a:b:c:d'), 429);
      assert.equal(await login('HasloNaSerwerze1', '203.0.113.8'), 200);
    } finally {
      delete process.env.APP_PASSWORD;
      delete process.env.TRUST_PROXY;
    }
  });
});
