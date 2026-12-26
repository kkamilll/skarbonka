const path = require('node:path');
const { exec } = require('node:child_process');
const { loadEnvFile } = require('./utils');

loadEnvFile(path.join(__dirname, '..', '.env'));

const { DB_PATH, backupDaily, closeDb } = require('./db');
const { createApp } = require('./app');
const { version } = require('../package.json');

const EXPLICIT_PORT = Boolean(process.env.PORT);
const START_PORT = parseInt(process.env.PORT, 10) || 3000;
const BIND_HOST = process.env.HOST || (EXPLICIT_PORT || process.env.APP_PASSWORD ? '0.0.0.0' : '127.0.0.1');
const SHOULD_OPEN = process.argv.includes('--open');

function openBrowser(url) {
  const cmd = process.platform === 'win32'
    ? `start "" "${url}"`
    : (process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`);
  exec(cmd, () => {});
}

const server = createApp();
let currentPort = START_PORT;

server.on('listening', () => {
  const addr = server.address();
  const boundPort = typeof addr === 'object' && addr ? addr.port : currentPort;
  const displayHost = BIND_HOST === '0.0.0.0' ? 'localhost' : BIND_HOST;
  const appUrl = `http://${displayHost}:${boundPort}`;

  console.log('\n=============================================================');
  console.log('  Skarbonka - uruchomiono serwer');
  console.log(`  Adres:          ${appUrl} (interfejs: ${BIND_HOST})`);
  console.log(`  Baza SQLite:    ${DB_PATH}`);
  console.log(`  Ochrona hasłem: ${process.env.APP_PASSWORD ? 'TAK (APP_PASSWORD)' : 'według ustawień bazy'}`);
  console.log('=============================================================\n');

  if (SHOULD_OPEN) openBrowser(appUrl);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && !EXPLICIT_PORT) {
    const nextPort = currentPort === 3000 ? 8080 : currentPort + 1;
    console.warn(`Port ${currentPort} jest zajęty - przełączam na port ${nextPort}...`);
    currentPort = nextPort;
    server.listen(currentPort, BIND_HOST);
  } else {
    console.error('Błąd serwera:', err);
    process.exit(1);
  }
});

function shutdown() {
  server.close(() => {
    closeDb();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

async function start() {
  // Druga kopia aplikacji na tej samej bazie tylko by myliła: pokaż tę, która już działa.
  const url = `http://127.0.0.1:${START_PORT}`;
  const running = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1000) }).then(r => r.json()).catch(() => null);
  if (running?.app === 'Skarbonka' && running.version === version) {
    console.log(`Skarbonka już działa: ${url}`);
    if (SHOULD_OPEN) openBrowser(url);
    closeDb();
    return;
  }
  if (['Skarbonka', 'Bilans'].includes(running?.app)) console.warn('Działa jeszcze starsza wersja aplikacji. Zamknij jej okno terminala.');
  backupDaily();
  server.listen(currentPort, BIND_HOST);
}

start();
