# Hosting

## Comparison

| | GitHub Pages | On your computer (now) | Own server (VPS) | Render, Railway, Fly.io | Later: several servers |
| --- | --- | --- | --- | --- | --- |
| Database | in the browser | SQLite | SQLite | SQLite on a paid permanent disk | PostgreSQL, e.g. Neon or Supabase |
| Where the data is | IndexedDB, this browser only | `data/finance.db` | path in `DATA_DIR` | disk attached to the service | in the database service |
| HTTPS | provided | not needed | Caddy | provided | provided |
| Code changes | none | none | none | none | yes: `server/db.js` and the queries in `server/` |
| Password | none | optional | `APP_PASSWORD` | `APP_PASSWORD` | `APP_PASSWORD` |

SQLite is a single file handled by the app itself, so there is no database server to install or pay for. It is enough as long as one copy of the app is running.

## GitHub Pages

In the repository choose Settings > Pages > Source: **GitHub Actions**. Every push to `main` runs the tests and publishes the page.

## Option A: own server (VPS)

```bash
git clone https://github.com/kkamilll/myBudget.git
cd myBudget
cp .env.example .env    # set a strong APP_PASSWORD and TRUST_PROXY=1, add HOST=127.0.0.1
npm start
```

Keep it running with systemd or pm2. [Caddy](https://caddyserver.com/) adds HTTPS by itself:

```
budget.example.com {
  reverse_proxy 127.0.0.1:3000
}
```

## Option B: Render, Railway or Fly.io

1. Create a Node.js service: build command `npm install`, start command `npm start`, Node.js 22.13 or newer.
2. Attach a permanent disk, for example at `/data`. Without it the database disappears after a restart.
3. Set `APP_PASSWORD`, `TRUST_PROXY=1` and `DATA_DIR=/data`.
4. Health check: `/api/health`.

Without `APP_PASSWORD` remote access is blocked.

## Moving data and backups

Move data between versions with the backup in Settings. The server also copies the database to `backups/` in `DATA_DIR` once a day. That is the same disk, so keep copies elsewhere too.
