// Starts the real server on an empty database in a temporary directory.
const { before, after } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myBudget-test-'));
process.env.DATA_DIR = dataDir;
delete process.env.APP_PASSWORD;

const { closeDb } = require('../server/db');
const { createApp } = require('../server/app');

const server = createApp();
const address = { port: 0, url: '' };

before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  address.port = server.address().port;
  address.url = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise(resolve => server.close(resolve));
  closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function reqJson(pathname, { method = 'GET', body, headers = {}, cookie = '' } = {}) {
  const res = await fetch(address.url + pathname, {
    method,
    headers: {
      ...(method !== 'GET' ? { 'Content-Type': 'application/json', 'X-Requested-With': 'myBudget' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  return { status: res.status, headers: res.headers, data: await res.json().catch(() => ({})) };
}

module.exports = { address, reqJson };
