const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const { getAuthState, handleAuthRoutes } = require('./auth');
const { handleApi, HttpError } = require('./api');
const { version } = require('../package.json');

const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}

function readBody(req, maxBytes = 1_000_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let aborted = false;

    req.on('data', chunk => {
      if (aborted) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        aborted = true;
        req.destroy();
        reject(new HttpError(413, 'Przesłane dane przekraczają dozwolony rozmiar.'));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (aborted) return;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw) ?? {});
      } catch {
        reject(new HttpError(400, 'Nieprawidłowy format JSON.'));
      }
    });

    req.on('error', err => {
      if (!aborted) reject(err);
    });
  });
}

function verifyCsrf(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return true;
  if (req.headers['x-requested-with'] !== 'Skarbonka') return false;

  const origin = req.headers.origin;
  if (origin) {
    try {
      const originHost = new URL(origin).host;
      if (originHost !== req.headers.host) return false;
    } catch {
      return false;
    }
  }
  return true;
}

const helpers = { sendJson, readBody, HttpError };

function createApp() {
  return http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    } catch {
      res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('400 Nieprawidłowy adres URL');
      return;
    }

    const pathname = url.pathname;

    if (pathname.startsWith('/api/')) {
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { status: 'ok', app: 'Skarbonka', version });
      }

      if (!verifyCsrf(req)) {
        return sendJson(res, 403, { error: 'Odrzucono żądanie (ochrona CSRF).' });
      }

      try {
        if ((await handleAuthRoutes(req, res, pathname, helpers)) !== false) return;

        const authState = getAuthState(req);
        if (!authState.authenticated) {
          return sendJson(res, authState.lockedRemoteWithoutPassword ? 403 : 401, {
            error: authState.lockedRemoteWithoutPassword
              ? 'Dostęp zablokowany: ustaw zmienną środowiskową APP_PASSWORD na serwerze.'
              : 'Wymagane zalogowanie.',
            requiresAuth: true,
            lockedRemoteWithoutPassword: authState.lockedRemoteWithoutPassword
          });
        }

        return await handleApi(req, res, pathname, helpers);
      } catch (err) {
        if (err instanceof HttpError) {
          return sendJson(res, err.status, { error: err.message });
        }
        console.error('Błąd API:', err);
        return sendJson(res, 500, { error: 'Wewnętrzny błąd serwera.' });
      }
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(pathname);
    } catch {
      res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('400 Nieprawidłowy adres URL');
      return;
    }

    if (decodedPath.includes('\0')) {
      res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('400 Nieprawidłowy adres URL');
      return;
    }

    const relPath = (decodedPath === '/' ? 'index.html' : decodedPath).replace(/^[/\\]+/, '');
    let filePath = path.resolve(PUBLIC_DIR, relPath);

    if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
      res.writeHead(403, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('403 Dostęp zabroniony');
      return;
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      if (!path.extname(relPath)) {
        filePath = path.join(PUBLIC_DIR, 'index.html');
      } else {
        res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 Nie znaleziono pliku');
        return;
      }
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    fs.readFile(filePath, (err, content) => {
      if (err) {
        res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 Nie znaleziono');
      } else {
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': contentType,
          'Cache-Control': 'no-store, no-cache, must-revalidate'
        });
        res.end(content);
      }
    });
  });
}

module.exports = { createApp };
