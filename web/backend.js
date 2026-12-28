import { createApi } from './server.js';
import { createDatabaseClass } from './database.js';

// Runs the server code in the browser. `storage` is { read(), write(record) } and a record looks like { version, bytes }.
export function createBackend(SQL, storage) {
  const DatabaseSync = createDatabaseClass(SQL);
  const { handleApi, HttpError, translateOldData } = createApi(DatabaseSync);
  const db = DatabaseSync.last;
  let version = 0;

  return async function call(method, pathname, body) {
    // Another tab may have saved something in the meantime.
    const saved = await storage.read();
    if (saved && saved.version !== version) {
      db.load(saved.bytes);
      translateOldData();
      version = saved.version;
    }

    let result = { status: 500, data: { error: 'Application error.' } };
    const helpers = { HttpError, readBody: async () => body ?? {}, sendJson: (_, status, data) => { result = { status, data }; } };
    try {
      await handleApi({ method, headers: {} }, {}, pathname, helpers);
    } catch (err) {
      if (!(err instanceof HttpError)) console.error(err);
      result = { status: err.status || 500, data: { error: err instanceof HttpError ? err.message : 'Application error.' } };
    }

    // Reading can write too: it posts salary and automatic payments.
    if (result.status < 400 && (method !== 'GET' || pathname === '/api/all-data')) {
      version = Date.now() + Math.random();
      await storage.write({ version, bytes: db.save() });
    }
    return result;
  };
}
