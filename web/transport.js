// GitHub Pages version: instead of a server, SQLite in the browser, saved in its IndexedDB.
import { createBackend } from './backend.js';
import { addDemoData } from './demo.js';

const isDemo = new URLSearchParams(location.search).has('demo');

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.onload = resolve;
    el.onerror = () => reject(new Error('Could not load the database. Reload the page.'));
    document.head.append(el);
  });
}

const done = req => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function openStorage() {
  if (isDemo) {
    let record = null;
    return { read: async () => record, write: async r => { record = r; } };
  }
  // The database keeps its old name so that data already saved in browsers is not lost.
  const open = indexedDB.open('skarbonka', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('files');
  const idb = await done(open);
  navigator.storage?.persist?.();
  return {
    read: () => done(idb.transaction('files').objectStore('files').get('database')),
    write: record => new Promise((resolve, reject) => {
      const tx = idb.transaction('files', 'readwrite');
      tx.objectStore('files').put(record, 'database');
      tx.oncomplete = resolve;
      tx.onerror = tx.onabort = () => reject(tx.error);
    })
  };
}

async function start() {
  await loadScript('vendor/sql-wasm.js');
  const SQL = await globalThis.initSqlJs({ locateFile: file => `vendor/${file}` });
  const call = createBackend(SQL, await openStorage());
  if (isDemo) await addDemoData(call);
  return call;
}

let backend = null;
const oneAtATime = fn => (navigator.locks && !isDemo ? navigator.locks.request('skarbonka', fn) : fn());
let queue = Promise.resolve();

export async function request(url, { method = 'GET', body } = {}) {
  let result;
  if (url === '/api/auth/status') {
    result = { status: 200, data: { authenticated: true, inBrowser: true, isDemo } };
  } else {
    backend ??= start();
    const call = await backend;
    const run = queue.then(() => oneAtATime(() => call(method, decodeURI(url), body && JSON.parse(body))));
    queue = run.catch(() => {});
    result = await run;
  }
  return { ok: result.status < 400, status: result.status, json: async () => result.data };
}
