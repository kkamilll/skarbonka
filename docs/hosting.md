# Hosting

| | GitHub Pages | Server |
| --- | --- | --- |
| Data | this browser only | shared, SQLite on a permanent disk |
| Password | none | `APP_PASSWORD` |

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
