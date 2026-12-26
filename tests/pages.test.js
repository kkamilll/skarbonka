const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

describe('Wersja na GitHub Pages', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skarbonka-pages-'));
  const url = file => pathToFileURL(path.join(dir, file)).href;
  let createBackend;
  let SQL;

  const memory = () => {
    let record = null;
    return { read: async () => record, write: async r => { record = r; } };
  };

  before(async () => {
    const { build } = await import('../scripts/build-pages.mjs');
    build(dir);
    fs.writeFileSync(path.join(dir, 'js/package.json'), '{"type":"module"}');
    ({ createBackend } = await import(url('js/backend.js')));
    SQL = await require('sql.js')();
  });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('liczy konto tak samo jak serwer i pamięta dane po ponownym otwarciu', async () => {
    const storage = memory();
    const call = createBackend(SQL, storage);
    const today = new Date().toLocaleDateString('sv');
    assert.equal((await call('POST', '/api/account', { balance: 1000 })).status, 200);
    await call('POST', '/api/bills', { name: 'Sklep', amount: 100, frequency: 'once', due_date: today });
    await call('POST', '/api/debts/split', { payer_name: 'Ja', total_amount: 100, title: 'Obiad', people: 'Łukasz, Ola', include_payer: true });
    assert.equal((await call('GET', '/api/all-data')).data.account.balance, 800);

    const reopened = createBackend(SQL, storage);
    const { data } = await reopened('GET', '/api/all-data');
    assert.equal(data.account.balance, 800);
    assert.equal(data.bills.length, 2);
  });

  it('nie nadpisuje zmian z drugiej karty', async () => {
    const storage = memory();
    const [first, second] = [createBackend(SQL, storage), createBackend(SQL, storage)];
    await first('POST', '/api/goals', { name: 'A', target_amount: 10 });
    await second('POST', '/api/goals', { name: 'B', target_amount: 10 });
    assert.equal((await first('GET', '/api/goals')).data.length, 2);
  });

  it('zwraca te same błędy co serwer i cofa nieudane zmiany', async () => {
    const call = createBackend(SQL, memory());
    const res = await call('POST', '/api/transactions', { type: 'withdraw', amount: 5 });
    assert.equal(res.status, 400);
    assert.match(res.data.error, /masz tylko 0\.00 zł/);
    assert.equal((await call('GET', '/api/nie-ma')).status, 404);
  });

  it('wczytuje dane demo', async () => {
    const { addDemoData } = await import(url('js/demo.js'));
    const call = createBackend(SQL, memory());
    await addDemoData(call);
    const { data } = await call('GET', '/api/all-data');
    assert.ok(data.account.balance > 0);
    assert.ok(data.bills.length > 10);
  });
});
