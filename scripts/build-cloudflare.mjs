import {readFile,readdir,mkdir,rm,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),out=path.join(root,'dist-cloudflare');
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.webmanifest':'application/manifest+json; charset=utf-8','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg','.txt':'text/plain; charset=utf-8','.xml':'application/xml; charset=utf-8'};
const binaryExt=new Set(['.png','.webp','.jpg','.jpeg']);
async function assets(directory){const result={};for(const file of await readdir(directory)){const ext=path.extname(file);if(!types[ext])continue;if(binaryExt.has(ext))result['/'+file]={type:types[ext],encoding:'base64',body:(await readFile(path.join(directory,file))).toString('base64')};else result['/'+file]={type:types[ext],body:await readFile(path.join(directory,file),'utf8')};}return result;}
const publicAssets=await assets(path.join(root,'public')),authAssets=await assets(path.join(root,'cloudflare/public'));
for(const pwaFile of ['/manifest.webmanifest','/sw.js','/favicon.svg','/apple-touch-icon.png','/icon-192.png','/icon-512.png','/icon-maskable-512.png'])if(publicAssets[pwaFile]){authAssets[pwaFile]=publicAssets[pwaFile];delete publicAssets[pwaFile];}
for(const name of ['/index.html','/app.js','/model.js','/style.css'])if(!publicAssets[name])throw new Error('Missing asset: '+name);
publicAssets['/app.js'].body=publicAssets['/app.js'].body.replaceAll('/signin-with-chatgpt?return_to=%2F','/login').replace('<span class="user-avatar small">HF</span>','<a class="btn ghost small" href="/login?password=1">Tài khoản</a>');
publicAssets['/app.js'].body=publicAssets['/app.js'].body.replace('else{state=demoState();demo=true;}','else{state=emptyState();demo=false;}');
publicAssets['/app.js'].body=publicAssets['/app.js'].body.replace('${demo?`<div class="banner">','${!demo&&!demoAccount&&!state.classes.length&&!state.students.length?`<div class="banner"><span><strong>Sổ lớp mới chưa có dữ liệu.</strong> Thêm lớp và học sinh để bắt đầu, hoặc nhập bản sao lưu nếu đã dùng app trước đây.</span><button class="btn secondary small" data-view="settings">Nhập dữ liệu</button></div>`:""}${demo?`<div class="banner">');
if(publicAssets['/app.js'].body.includes('signin-with-chatgpt'))throw new Error('Standalone bundle still references ChatGPT sign-in');
const assetHash=body=>createHash('sha256').update(body).digest('hex').slice(0,8);
const modelHash=assetHash(publicAssets['/model.js'].body);
const persistenceHash=assetHash(publicAssets['/persistence.js'].body);
publicAssets['/app.js'].body=publicAssets['/app.js'].body
  .replaceAll("'./persistence.js'",`'./persistence.js?v=${persistenceHash}'`)
  .replaceAll("'/model.js'",`'/model.js?v=${modelHash}'`);
const appHash=assetHash(publicAssets['/app.js'].body);
const styleHash=assetHash(publicAssets['/style.css'].body);
publicAssets['/index.html'].body=publicAssets['/index.html'].body
  .replace('href="/style.css"',`href="/style.css?v=${styleHash}"`)
  .replace('src="/app.js"',`src="/app.js?v=${appHash}"`);
for(const name of ['/site.css','/site.js','/auth.css','/auth.js']){
  if(!authAssets[name])continue;
  const hash=assetHash(authAssets[name].body);
  for(const [key,asset] of Object.entries(authAssets)){
    if(key.endsWith('.html'))asset.body=asset.body.replaceAll(`"${name}"`,`"${name}?v=${hash}"`);
  }
}
let model=publicAssets['/model.js'].body;if(/^import\s/m.test(model))throw new Error('Unexpected model dependency');
model=model.replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|class)\b)/gm,'');
let seed=await readFile(path.join(root,'cloudflare/demo.js'),'utf8');
const seedImport=seed.match(/^import \{([^}]+)\} from [^;]+;/m);
if(!seedImport)throw new Error('Missing demo model imports');
const names=[...new Set(['emptyState','validateState',...seedImport[1].split(',').map(x=>x.trim())])];
const modelModule='const MODEL=(()=>{\n'+model+'\nreturn {'+names.join(',')+'};\n})();\n';
seed=seed.replace(seedImport[0],'const {'+seedImport[1]+'}=MODEL;').replace('export function createShowcaseState','function createShowcaseState');
let persistence=publicAssets['/persistence.js'].body.replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|class)\b)/gm,'');
const persistenceModule='const PERSISTENCE=(()=>{\n'+persistence+'\nreturn {COLLECTIONS,stateRoot,stateChanges,applyChanges,entriesState,cacheLeaves,updatedCacheLeaves,groupChanges};\n})();\n';
let relational=await readFile(path.join(root,'worker/relational.js'),'utf8');
relational=relational.replace("import {emptyState,validateState} from '../public/model.js';",'const {emptyState,validateState}=MODEL;').replace("import {COLLECTIONS,stateRoot,stateChanges,applyChanges,entriesState,cacheLeaves,updatedCacheLeaves,groupChanges} from '../public/persistence.js';",'const {COLLECTIONS,stateRoot,stateChanges,applyChanges,entriesState,cacheLeaves,updatedCacheLeaves,groupChanges}=PERSISTENCE;').replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|class)\b)/gm,'');
const relationalModule='const createBookStore=(()=>{\n'+relational+'\nreturn createBookStore;\n})();\n';
let quota=await readFile(path.join(root,'worker/quota.js'),'utf8');quota=quota.replace(/^export\s+/gm,'');
const quotaModule='const {configuredQuota,databaseQuota}=(()=>{\n'+quota+'\nreturn {configuredQuota,databaseQuota};\n})();\n';
let core=await readFile(path.join(root,'worker/index.js'),'utf8');
core=core.replace("import {databaseQuota} from './quota.js';",'').replace("import { emptyState, validateState } from '../public/model.js';",'const {emptyState,validateState}=MODEL;').replace("import {createBookStore} from './relational.js';",'').replace('export function createWorker','function createWorker').replace('export default createWorker({});','');
let webpush=await readFile(path.join(root,'cloudflare/webpush.js'),'utf8');webpush=webpush.replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|class)\b)/gm,'');
const webpushModule='const {sendWebPush}=(()=>{\n'+webpush+'\nreturn {sendWebPush};\n})();\n';
let auth=await readFile(path.join(root,'cloudflare/auth.js'),'utf8');auth=auth.replace("import {configuredQuota,databaseQuota} from '../worker/quota.js';",'').replace("import {emptyState} from '../public/model.js';",'const {emptyState}=MODEL;').replace("import {sendWebPush} from './webpush.js';",'').replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|class)\b)/gm,'');
const bundle=quotaModule+modelModule+persistenceModule+relationalModule+webpushModule+'const makeDemoState=(()=>{\n'+seed+'\nreturn createShowcaseState;\n})();\nconst createWorker=(()=>{\n'+core+'\nreturn createWorker;\n})();\nconst createPasswordApp=(()=>{\n'+auth+'\nreturn createPasswordApp;\n})();\nexport default createPasswordApp(createWorker('+JSON.stringify(publicAssets)+',{storage:"auto"}),'+JSON.stringify(authAssets)+',{makeDemoState});\n';
await rm(out,{recursive:true,force:true});await mkdir(out,{recursive:true});await writeFile(path.join(out,'worker.mjs'),bundle);
const check=spawnSync(process.execPath,['--check',path.join(out,'worker.mjs')],{encoding:'utf8'});if(check.status)throw new Error(check.stderr);
console.log('Built independent Cloudflare app with password login.');
