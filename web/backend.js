import { createApi } from './server.js';
import { createDatabaseClass } from './database.js';

// Uruchamia kod serwera w przeglądarce. `storage` to { read(), write(record) }, a rekord ma postać { version, bytes }.
export function createBackend(SQL, storage) {
  const DatabaseSync = createDatabaseClass(SQL);
  const { handleApi, HttpError } = createApi(DatabaseSync);
  const db = DatabaseSync.last;
  let version = 0;

  return async function call(method, pathname, body) {
    // Inna karta mogła w międzyczasie coś zapisać.
    const saved = await storage.read();
    if (saved && saved.version !== version) {
      db.load(saved.bytes);
      version = saved.version;
    }

    let result = { status: 500, data: { error: 'Błąd aplikacji.' } };
    const helpers = { HttpError, readBody: async () => body ?? {}, sendJson: (_, status, data) => { result = { status, data }; } };
    try {
      await handleApi({ method, headers: {} }, {}, pathname, helpers);
    } catch (err) {
      if (!(err instanceof HttpError)) console.error(err);
      result = { status: err.status || 500, data: { error: err instanceof HttpError ? err.message : 'Błąd aplikacji.' } };
    }

    // Odczyt danych też może zapisać: księguje wypłatę i opłaty automatyczne.
    if (result.status < 400 && (method !== 'GET' || pathname === '/api/all-data')) {
      version = Date.now() + Math.random();
      await storage.write({ version, bytes: db.save() });
    }
    return result;
  };
}
