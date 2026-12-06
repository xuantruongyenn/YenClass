import { readFile, writeFile, readdir, mkdir, rm, cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const manifest = JSON.parse(await readFile(path.join(root, '.openai/hosting.json'), 'utf8'));
if (!manifest.project_id) throw new Error('Missing Site project_id.');
const publicDir = path.join(root, 'public');
const mimeTypes = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json; charset=utf-8', '.png': 'image/png' };
const assets = {};
for (const name of await readdir(publicDir)) {
  const ext = path.extname(name);
  if (!mimeTypes[ext]) continue;
  assets['/' + name] = ext === '.png'
    ? { type: mimeTypes[ext], encoding: 'base64', body: (await readFile(path.join(publicDir, name))).toString('base64') }
    : { type: mimeTypes[ext], body: await readFile(path.join(publicDir, name), 'utf8') };
}
for (const name of ['/index.html', '/app.js', '/model.js', '/style.css']) {
  if (!assets[name]) throw new Error('Missing application asset: ' + name);
}
let model = assets['/model.js'].body;
if (/^import\s/m.test(model)) throw new Error('Domain module must have no external dependencies.');
model = model.replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|class)\b)/gm, '');
const bundledModel = 'const { emptyState, validateState } = (() => {\n' + model + '\nreturn { emptyState, validateState };\n})();\n';
let persistence=assets['/persistence.js'].body.replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|class)\b)/gm,'');
const persistenceModule='const PERSISTENCE=(()=>{\n'+persistence+'\nreturn {COLLECTIONS,stateRoot,stateChanges,applyChanges,entriesState,cacheLeaves,updatedCacheLeaves,groupChanges};\n})();\n';
let relational=await readFile(path.join(root,'worker/relational.js'),'utf8');
relational=relational.replace("import {emptyState,validateState} from '../public/model.js';",'').replace("import {COLLECTIONS,stateRoot,stateChanges,applyChanges,entriesState,cacheLeaves,updatedCacheLeaves,groupChanges} from '../public/persistence.js';",'const {COLLECTIONS,stateRoot,stateChanges,applyChanges,entriesState,cacheLeaves,updatedCacheLeaves,groupChanges}=PERSISTENCE;').replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|class)\b)/gm,'');
const storeModule=persistenceModule+'const createBookStore=(()=>{\n'+relational+'\nreturn createBookStore;\n})();\n';
let quota=await readFile(path.join(root,'worker/quota.js'),'utf8');quota=quota.replace(/^export\s+/gm,'');
const quotaModule='const {configuredQuota,databaseQuota}=(()=>{\n'+quota+'\nreturn {configuredQuota,databaseQuota};\n})();\n';
let worker = await readFile(path.join(root, 'worker/index.js'), 'utf8');
worker = worker.replace("import {databaseQuota} from './quota.js';",quotaModule);
worker = worker.replace("import { emptyState, validateState } from '../public/model.js';", bundledModel);
worker = worker.replace("import {createBookStore} from './relational.js';",storeModule);
worker = worker.replace('export function createWorker', 'function createWorker');
worker = worker.replace('export default createWorker({});', 'export default createWorker(' + JSON.stringify(assets) + ');');
await rm(dist, { recursive: true, force: true });
await mkdir(path.join(dist, 'server'), { recursive: true });
await mkdir(path.join(dist, '.openai'), { recursive: true });
await writeFile(path.join(dist, 'server/index.js'), worker);
await writeFile(path.join(dist, '.openai/hosting.json'), JSON.stringify(manifest, null, 2) + '\n');
await cp(path.join(root, 'drizzle'), path.join(dist, 'drizzle'), { recursive: true });
await writeFile(path.join(dist, 'server/wrangler.json'), JSON.stringify({
  name: 'lop-nho',
  main: 'index.js',
  compatibility_date: '2026-11-01',
  compatibility_flags: ['nodejs_compat'],
  d1_databases: [{ binding: 'DB', database_name: 'lop-nho', database_id: 'local-preview', migrations_dir: '../drizzle' }],
}, null, 2) + '\n');
const check = spawnSync(process.execPath, ['--check', path.join(dist, 'server/index.js')], { encoding: 'utf8' });
if (check.status) throw new Error(check.stderr || 'Invalid Worker bundle');
console.log('Built Worker, ' + Object.keys(assets).length + ' application assets, and D1 migration.');
