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
  console.log('  myBudget - server started');
  console.log(`  Address:         ${appUrl} (interface: ${BIND_HOST})`);
  console.log(`  SQLite database: ${DB_PATH}`);
  console.log(`  Password:        ${process.env.APP_PASSWORD ? 'YES (APP_PASSWORD)' : 'as set in the app'}`);
  console.log('=============================================================\n');

  if (SHOULD_OPEN) openBrowser(appUrl);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && !EXPLICIT_PORT) {
    const nextPort = currentPort === 3000 ? 8080 : currentPort + 1;
    console.warn(`Port ${currentPort} is in use - switching to port ${nextPort}...`);
    currentPort = nextPort;
    server.listen(currentPort, BIND_HOST);
  } else {
    console.error('Server error:', err);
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
  // A second copy of the app on the same database would only confuse: show the one already running.
  const url = `http://127.0.0.1:${START_PORT}`;
  const running = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1000) }).then(r => r.json()).catch(() => null);
  if (running?.app === 'myBudget' && running.version === version) {
    console.log(`myBudget is already running: ${url}`);
    if (SHOULD_OPEN) openBrowser(url);
    closeDb();
    return;
  }
  if (['Skarbonka', 'Bilans'].includes(running?.app)) console.warn('An older version of the app is still running. Close its terminal window.');
  backupDaily();
  server.listen(currentPort, BIND_HOST);
}

start();
