import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {sqliteD1} from './helpers/sqlite-d1.mjs';
import {createWorker} from '../worker/index.js';
import {createPasswordApp,passwordProof,passwordVerifier} from '../cloudflare/auth.js';
import {createShowcaseState} from '../cloudflare/demo.js';
import {emptyState} from '../public/model.js';
import {createPersistenceClient} from '../public/persistence.js';
import {migrationStatements,activateMigrationSQL} from '../worker/migrate-relational.js';
const salt='a1'.repeat(16),verifierSalt='b2'.repeat(32),proof=await passwordProof('Private integration test password!',salt),verifier=await passwordVerifier(proof,verifierSalt);
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec('PRAGMA foreign_keys=ON');db.exec(readFileSync(new URL('../cloudflare/schema.sql',import.meta.url),'utf8'));
 const insert=db.prepare('INSERT INTO auth_users(id,username,email,role,client_salt,verifier_salt,verifier,must_change_password,created_at) VALUES(?,?,?,?,?,?,?,0,?)');insert.run('owner','truong','owner@example.test','owner',salt,verifierSalt,verifier,'2026-11-19');insert.run('demo','demo','demo@example.test','demo',salt,verifierSalt,verifier,'2026-11-19');
 const state=createShowcaseState('2026-11-19'),legacy=JSON.stringify(state);db.prepare('INSERT INTO app_state VALUES(?,?,102,?)').run('classroom',legacy,'2026-11-19');const DB=sqliteD1(db),core=createWorker({}, {storage:'auto'}),app=createPasswordApp(core,{}, {makeDemoState:()=>createShowcaseState('2026-11-19')});
 const send=(path,options={},cookie='')=>app.fetch(new Request('https://school.test'+path,{...options,headers:{origin:'https://school.test','content-type':'application/json',cookie,...options.headers}}),{DB});
 async function login(email){const r=await send('/api/auth/login',{method:'POST',body:JSON.stringify({email,proof})});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0];}
 async function signup(email){const r=await send('/api/auth/register',{method:'POST',body:JSON.stringify({email,displayName:'Thầy cô mới',salt,proof,securityAnswers:['Minh An','THPT Chu Văn An','Cô Hương']})});assert.equal(r.status,201);return r.headers.get('set-cookie').split(';')[0];}
 const client=cookie=>createPersistenceClient((path,options={})=>send(path,options,cookie));return{db,DB,state,legacy,send,login,signup,client};
}
test('an existing owner session survives migration and preserves every original record and password',async t=>{
 const f=fixture(t),cookie=await f.login('owner@example.test'),beforeAuth={...f.db.prepare("SELECT * FROM auth_users WHERE id='owner'").get()},before=await f.client(cookie).load();assert.deepEqual(before.state,f.state);assert.equal(before.revision,102);
 for(const sql of migrationStatements('classroom',102))f.db.exec(sql);assert.equal(f.db.prepare(activateMigrationSQL('classroom',102)).run().changes,1);const loaded=await f.client(cookie).load();assert.equal(loaded.storage,'relational');assert.equal(loaded.revision,102);assert.deepEqual(loaded.state,f.state);assert.equal(f.db.prepare("SELECT data FROM app_state WHERE id='classroom'").get().data,f.legacy);assert.deepEqual({...f.db.prepare("SELECT * FROM auth_users WHERE id='owner'").get()},beforeAuth);
 const next=structuredClone(loaded.state);next.settings.teacherName='Owner changes after migration';await f.client(cookie).save(loaded.state,next,loaded.revision,loaded.workspaceKey,true);assert.equal((await f.client(cookie).load()).state.settings.teacherName,'Owner changes after migration');assert.equal(f.db.prepare("SELECT data FROM app_state WHERE id='classroom'").get().data,f.legacy);
});
test('registered teachers use normalized books, every new write route checks workspace/origin, and books stay isolated',async t=>{
 const f=fixture(t),a=await f.signup('co.mai@edu.vn'),b=await f.signup('thay.nam@edu.vn'),client=f.client(a),first=await client.load();assert.equal(first.storage,'relational');assert.equal(f.db.prepare("SELECT count(*) n FROM app_state WHERE id LIKE 'teacher:%'").get().n,0);const next=structuredClone(first.state);next.classes.push({id:'own-class',name:'My class',days:[2],start:'17:00',end:'19:00',rate:100000});await client.save(first.state,next,first.revision,first.workspaceKey,true);assert.equal((await f.client(b).load()).state.classes.length,0);assert.deepEqual((await f.client(await f.login('owner@example.test')).load()).state,f.state);
 for(const [path,method,body] of [['/api/state','PATCH',{revision:1,root:emptyState(),changes:[]}],['/api/state/uploads','POST',{revision:1,root:emptyState(),partCount:1}],['/api/state/uploads/00000000-0000-0000-0000-000000000000','DELETE',{}]]){
  assert.equal((await f.send(path,{method,body:JSON.stringify(body)},a)).status,409);assert.equal((await f.send(path,{method,headers:{'x-workspace-key':first.workspaceKey,origin:'https://other.test'},body:JSON.stringify(body)},a)).status,403);
 }
 const stale=await f.send('/api/state',{method:'PATCH',headers:{'x-workspace-key':first.workspaceKey},body:JSON.stringify({revision:1,root:emptyState(),changes:[]})},b);assert.equal(stale.status,409);assert.equal((await stale.json()).code,'workspace_changed');
});
test('demo normalized reset, logout and expiry never delete real teacher books or the original owner snapshot',async t=>{
 const f=fixture(t),teacher=await f.signup('real.teacher@edu.vn'),demo=await f.login('demo'),book=await f.client(demo).load();assert.equal(book.storage,'relational');assert.equal(book.state.students.length,18);const result=await f.send('/api/demo/reset',{method:'POST',headers:{'x-workspace-key':book.workspaceKey},body:'{}'},demo);assert.equal(result.status,200);assert.equal((await result.json()).revision,2);assert.equal((await f.send('/api/auth/logout',{method:'POST',body:'{}'},demo)).status,200);assert.equal(f.db.prepare("SELECT count(*) n FROM classroom_books WHERE id LIKE 'demo:%'").get().n,0);assert.equal((await f.client(teacher).load()).revision,1);assert.equal(f.db.prepare("SELECT data FROM app_state WHERE id='classroom'").get().data,f.legacy);
});
