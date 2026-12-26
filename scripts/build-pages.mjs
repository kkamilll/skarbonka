// Składa statyczną wersję aplikacji (dist/) na GitHub Pages: interfejs + kod serwera + SQLite w WebAssembly.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'";

// Zbiera moduły CommonJS potrzebne w przeglądarce, zaczynając od server/api.js.
function bundleServer() {
  const modules = new Map();
  const visit = file => {
    const id = path.relative(root, file).replaceAll('\\', '/');
    if (modules.has(id)) return id;
    modules.set(id, '');
    const code = fs.readFileSync(file, 'utf8').replace(/require\('(\.[^']+)'\)/g, (_, target) =>
      `require('${visit(createRequire(file).resolve(target))}')`);
    modules.set(id, code);
    return id;
  };
  const entry = visit(path.join(root, 'server/api.js'));
  const body = [...modules].map(([id, code]) => `'${id}'(module, require, process, __dirname) {\n${code}\n}`).join(',\n');
  return `// Plik wygenerowany przez scripts/build-pages.mjs
const modules = {
${body}
};

export function createApi(DatabaseSync) {
  const join = (...parts) => parts.join('/');
  const builtins = {
    'node:sqlite': { DatabaseSync },
    'node:fs': { existsSync: () => true },
    'node:path': { join, resolve: join },
    'node:crypto': { randomBytes: n => ({ toString: () => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('') }) }
  };
  const cache = {};
  const require = id => {
    if (builtins[id]) return builtins[id];
    if (!cache[id]) {
      cache[id] = { exports: {} };
      modules[id](cache[id], require, { env: {} }, '');
    }
    return cache[id].exports;
  };
  return require('${entry}');
}
`;
}

export function build(out = path.join(root, 'dist')) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.cpSync(path.join(root, 'public'), out, { recursive: true });
  for (const file of ['backend.js', 'database.js', 'demo.js', 'transport.js']) {
    fs.copyFileSync(path.join(root, 'web', file), path.join(out, 'js', file));
  }
  fs.writeFileSync(path.join(out, 'js/server.js'), bundleServer());

  const sqlJs = path.join(root, 'node_modules/sql.js');
  fs.mkdirSync(path.join(out, 'vendor'));
  for (const file of ['dist/sql-wasm.js', 'dist/sql-wasm.wasm', 'LICENSE']) {
    fs.copyFileSync(path.join(sqlJs, file), path.join(out, 'vendor', path.basename(file)));
  }

  const index = path.join(out, 'index.html');
  const html = fs.readFileSync(index, 'utf8');
  fs.writeFileSync(index, html.replace('<meta charset="UTF-8">', `<meta charset="UTF-8">\n  <meta http-equiv="Content-Security-Policy" content="${CSP}">`));
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(`Gotowe: ${build()}`);
