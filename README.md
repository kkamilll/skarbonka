# myBudget

[![CI](https://github.com/kkamilll/myBudget/actions/workflows/ci.yml/badge.svg)](https://github.com/kkamilll/myBudget/actions/workflows/ci.yml)

A simple home budget app. See how much you have, how much you can still spend this month, and who owes whom.

**[Try the demo](https://kkamilll.github.io/myBudget/?demo)** · **[Open the app](https://kkamilll.github.io/myBudget/)** (data is saved only in your browser)

![Month view](docs/screenshot.png)

## Features

- **Account:** income, expenses, savings and debts in one balance
- **Recurring entries:** monthly and yearly bills, with salary and subscriptions added automatically
- **Plan:** how much is left to spend per day until the end of the month
- **Limits:** monthly spending limits per category, with a warning when you go over
- **Savings:** goals with the amount to put aside each month
- **Debts:** who owes whom, and bill splitting
- **Comfort:** JSON backup and restore, CSV export, light and dark theme, mobile layout

The account is in Polish złoty (PLN). Debts can also be in other currencies.

## Getting started

Requires [Node.js](https://nodejs.org) 22.13 or newer. There is nothing to install.

```bash
git clone https://github.com/kkamilll/myBudget.git
cd myBudget
npm run start:open    # http://localhost:3000
```

On Windows you can also double-click `Start myBudget.bat`.

## Where data is stored

| Version | Storage |
| --- | --- |
| Local or on a server | SQLite file in `data/`, copied to `data/backups/` on start, once a day |
| GitHub Pages | This browser only (SQLite in IndexedDB), nothing is sent anywhere |

Use the backup in Settings to move data between them.

## Configuration

These apply to the server version. Set them as environment variables or in a `.env` file (see [`.env.example`](.env.example)).

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `127.0.0.1`, or `0.0.0.0` when `PORT` or `APP_PASSWORD` is set | Interface the server listens on |
| `APP_PASSWORD` | none | Access password; without it you can set one in Settings |
| `TRUST_PROXY` | off | Set to `1` only when running behind a reverse proxy |
| `DATA_DIR` | `./data` | Directory for the database and its backups |

## Hosting

| | Where | Database | What it takes |
| --- | --- | --- | --- |
| **Now** | GitHub Pages | in the browser | nothing, published on every `git push` |
| **Now** | Your computer | SQLite | `npm run start:open` |
| **Can be** | Own server (VPS) | SQLite | Node.js, a domain, HTTPS (Caddy) and a strong `APP_PASSWORD` |
| **Can be** | Render, Railway, Fly.io | SQLite | connect the repository, add a paid permanent disk and `APP_PASSWORD` |
| **Later** | Several servers | PostgreSQL, e.g. Neon or Supabase | changes to the database queries |

Step by step: [docs/hosting.md](docs/hosting.md).

## Security

Passwords set in the app are hashed with scrypt, sessions use HttpOnly cookies and login attempts are limited. Requests that change data are origin checked, and a Content Security Policy is enforced.

## Architecture

Node.js, SQLite, frontend in plain JavaScript. The GitHub Pages version runs the same server code in the browser.

```
server/   API and logic
public/   interface
web/      browser version of the database and API
scripts/  build for GitHub Pages
tests/    API, security and unit tests
```

Run `npm install` once, then `npm test` or `npm run build` (static version in `dist/`). Every push to `main` runs the tests and publishes the page. Planned work is listed in [TODO.md](TODO.md).

## Author and license

[Kamil](https://github.com/kkamilll). Released under the [MIT](LICENSE) license.
