// Same interface as node:sqlite, but on SQLite compiled to WebAssembly (sql.js).
export function createDatabaseClass(SQL) {
  return class DatabaseSync {
    static last = null;

    constructor() {
      this.load();
      DatabaseSync.last = this;
    }

    load(bytes) {
      this.inner?.close();
      this.inner = new SQL.Database(bytes);
      this.inner.run('PRAGMA foreign_keys = ON');
    }

    // Exporting in sql.js reopens the database, so settings have to be restored.
    save() {
      const bytes = this.inner.export();
      this.inner.run('PRAGMA foreign_keys = ON');
      return bytes;
    }

    exec(sql) {
      this.inner.exec(sql);
    }

    prepare(sql) {
      const rows = (params, limit = Infinity) => {
        const stmt = this.inner.prepare(sql);
        try {
          stmt.bind(params);
          const out = [];
          while (out.length < limit && stmt.step()) out.push(stmt.getAsObject());
          return out;
        } finally {
          stmt.free();
        }
      };
      return {
        all: (...params) => rows(params),
        get: (...params) => rows(params, 1)[0],
        run: (...params) => {
          rows(params);
          return { changes: this.inner.getRowsModified(), lastInsertRowid: this.inner.exec('SELECT last_insert_rowid()')[0].values[0][0] };
        }
      };
    }
  };
}
