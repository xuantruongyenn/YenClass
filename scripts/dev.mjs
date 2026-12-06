import http from 'node:http';
import { readFile, mkdir, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorker } from '../worker/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function arg(name, fallback) { const i = process.argv.indexOf(name); return i < 0 ? fallback : process.argv[i + 1]; }
const port = Number(arg('--port', '4173'));
const host = arg('--host', '0.0.0.0');
await mkdir(path.join(root, '.sites-runtime'), { recursive: true });
const sqlite = new DatabaseSync(path.join(root, '.sites-runtime/preview.sqlite'));
sqlite.exec('CREATE TABLE IF NOT EXISTS preview_migrations (name TEXT PRIMARY KEY NOT NULL)');
for (const name of (await readdir(path.join(root, 'drizzle'))).filter(n => n.endsWith('.sql')).sort()) {
  if (sqlite.prepare('SELECT name FROM preview_migrations WHERE name = ?').get(name)) continue;
  sqlite.exec('BEGIN');
  try {
    sqlite.exec(await readFile(path.join(root, 'drizzle', name), 'utf8'));
    sqlite.prepare('INSERT INTO preview_migrations (name) VALUES (?)').run(name);
    sqlite.exec('COMMIT');
  } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
}
const DB = { prepare(sql) { return { bind(...params) { return {
  async first() { return sqlite.prepare(sql).get(...params) || null; },
  async run() { const result = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: result.changes } }; },
}; } }; } };
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json; charset=utf-8', '.png': 'image/png' };
const server = http.createServer(async (req, res) => {
  try {
    const assets = {};
    for (const name of await readdir(path.join(root, 'public'))) {
      const ext = path.extname(name);
      if (!types[ext]) continue;
      assets['/' + name] = ext === '.png'
        ? { type: types[ext], encoding: 'base64', body: (await readFile(path.join(root, 'public', name))).toString('base64') }
        : { type: types[ext], body: await readFile(path.join(root, 'public', name), 'utf8') };
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) if (value) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
    // Development adapter only; this module is never included in production builds.
    headers.set('oai-authenticated-user-id', 'local-preview');
    const origin = req.headers.origin;
    const protocol = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || (origin?.startsWith('https://') ? 'https' : 'http');
    const request = new Request(protocol + '://' + req.headers.host + req.url, {
      method: req.method, headers,
      ...(!['GET', 'HEAD'].includes(req.method) ? { body: Readable.toWeb(req), duplex: 'half' } : {}),
    });
    const response = await createWorker(assets).fetch(request, { DB });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error);
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Preview request failed');
  }
});
server.listen(port, host, () => console.log(`Hofuda preview listening at http://${host}:${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => { sqlite.close(); process.exit(0); }));
