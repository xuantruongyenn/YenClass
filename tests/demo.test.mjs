import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createPasswordApp,passwordProof,passwordVerifier} from '../cloudflare/auth.js';
import {createWorker} from '../worker/index.js';
import {createShowcaseState} from '../cloudflare/demo.js';
import {emptyState,validateState,invoiceBalance,monthOf} from '../public/model.js';
const ownerSalt='a1'.repeat(16),demoSalt='b2'.repeat(16),verifierSalt='c3'.repeat(32);
const ownerProof=await passwordProof('Private owner test password',ownerSalt),demoProof=await passwordProof('LopCoYen@2026',demoSalt);
const ownerVerifier=await passwordVerifier(ownerProof,verifierSalt),demoVerifier=await passwordVerifier(demoProof,verifierSalt);
function fixture(t) {
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(readFileSync(new URL('../cloudflare/schema.sql',import.meta.url),'utf8'));
 const insert=db.prepare('INSERT INTO auth_users(id,username,email,role,client_salt,verifier_salt,verifier,must_change_password,created_at) VALUES(?,?,?,?,?,?,?,0,?)');
 insert.run('owner','truong','owner@example.test','owner',ownerSalt,verifierSalt,ownerVerifier,'2026-11-19');
 insert.run('demo','demo','demo@example.test','demo',demoSalt,verifierSalt,demoVerifier,'2026-11-19');
 const real=emptyState();real.settings.teacherName='Private owner book';db.prepare('INSERT INTO app_state VALUES(?,?,7,?)').run('classroom',JSON.stringify(real),'2026-11-19');
 const initial={...db.prepare('SELECT * FROM app_state WHERE id=?').get('classroom')};
 const DB={prepare(sql){return{bind(...params){return{async first(){return db.prepare(sql).get(...params)||null},async run(){return{meta:{changes:db.prepare(sql).run(...params).changes}}}}}}}};
 let clock=Date.parse('2026-11-19T00:00:00Z');
 const app=createPasswordApp(createWorker({}),{}, {now:()=>clock,makeDemoState:()=>createShowcaseState('2026-11-19')});
 const raw=(path,method='GET',data,cookie='',headers={})=>app.fetch(new Request('https://demo.test'+path,{method,headers:{origin:'https://demo.test','content-type':'application/json','cf-connecting-ip':'192.0.2.1',cookie,...headers},...(data!==undefined?{body:JSON.stringify(data)}:{})}),{DB});
 const send=async(path,method='GET',data,cookie='',headers={})=>{
  if(cookie&&((path==='/api/state'&&method==='PUT')||(path==='/api/demo/reset'&&method==='POST'))&&!('x-workspace-key' in headers)){
   const book=await(await raw('/api/state','GET',undefined,cookie)).json();if(book.workspaceKey)headers={...headers,'x-workspace-key':book.workspaceKey};
  }
  return raw(path,method,data,cookie,headers);
 };
 const login=async(username='demo',proof=demoProof)=>{const response=await send('/api/auth/login','POST',{username,proof});return{response,cookie:response.headers.get('set-cookie')?.split(';')[0]}};
 return{db,send,login,initial,advance:ms=>clock+=ms,ownerUnchanged:()=>assert.deepEqual({...db.prepare('SELECT * FROM app_state WHERE id=?').get('classroom')},initial)};
}
test('showcase covers recurring/one-off tutoring, makeups, changes, homework and fee states across calendar boundaries',()=>{
 for(const date of ['2026-11-19','2027-01-01','2028-02-29','2026-12-31']) {
  const s=createShowcaseState(date);validateState(s);assert.equal(s.students.length,18);assert.equal(s.classes.length,3);assert.equal(s.supplementaryPlans.length,3);
  assert.ok(s.students.every(st=>st.name&&!st.name.includes('(mẫu)')&&st.parentName&&!st.phone));assert.ok(s.students.some(st=>st.active===false));
  assert.ok(s.sessions.some(x=>x.kind==='supplementary'&&!x.planId));assert.ok(s.sessions.some(x=>x.planId));assert.ok(s.sessions.some(x=>x.makeups.length));assert.ok(s.sessions.some(x=>x.extras?.length));
  assert.ok(s.sessions.some(x=>x.date!==x.originalDate));assert.ok(s.sessions.some(x=>x.status==='cancelled'));assert.ok(s.sessions.some(x=>x.homeworkAssigned&&Object.values(x.attendance).some(a=>a.reviewed)));
  const invoices=s.invoices.filter(x=>x.month===monthOf(date));assert.ok(invoices.some(x=>x.lines.some(l=>!l.sessionId&&l.amount>0)));assert.ok(invoices.some(x=>!x.notifiedAt));assert.ok(invoices.some(x=>x.notifiedAt&&invoiceBalance(x)>0));assert.ok(invoices.some(x=>x.payments.length&&invoiceBalance(x)===0));
 }
});
test('demo login uses its own salt and creates an expiring sandbox with complete sample data',async t=>{
 const f=fixture(t);assert.equal((await(await f.send('/api/auth/options?username=DEMO')).json()).salt,demoSalt);assert.equal((await(await f.send('/api/auth/options')).json()).salt,ownerSalt);
 assert.equal((await f.login('demo',ownerProof)).response.status,401);
 const one=await f.login();assert.equal(one.response.status,200);assert.match(one.response.headers.get('set-cookie'),/Max-Age=7200/);assert.equal((await one.response.json()).mustChangePassword,false);
 const status=await(await f.send('/api/auth/status','GET',undefined,one.cookie)).json();assert.equal(status.demoAccount,true);
 const book=await(await f.send('/api/state','GET',undefined,one.cookie)).json();assert.equal(book.demoAccount,true);assert.equal(book.state.students.length,18);assert.equal(book.revision,1);f.ownerUnchanged();
});
test('two demo sessions persist independent changes; headers, query params and request fields cannot choose the owner book',async t=>{
 const f=fixture(t),a=await f.login(),b=await f.login();
 const get=async cookie=>(await f.send('/api/state','GET',undefined,cookie)).json();const first=await get(a.cookie);first.state.settings.teacherName='Demo session A';
 const changed=await f.send('/api/state','PUT',{...first,stateId:'classroom',role:'owner'},a.cookie,{'oai-authenticated-user-id':'owner'});assert.equal(changed.status,200);
 assert.equal((await get(a.cookie)).state.settings.teacherName,'Demo session A');assert.notEqual((await get(b.cookie)).state.settings.teacherName,'Demo session A');
 assert.equal((await f.send('/api/state?id=classroom','GET',undefined,a.cookie,{'oai-authenticated-user-id':'owner'})).status,200);f.ownerUnchanged();
 const owner=await f.login('owner@example.test',ownerProof);const real=await get(owner.cookie);assert.equal(real.demoAccount,false);assert.equal(real.state.settings.teacherName,'Private owner book');
});
test('reset replaces only this sandbox, increases revision and rejects stale writes',async t=>{
 const f=fixture(t),a=await f.login(),b=await f.login();const original=await(await f.send('/api/state','GET',undefined,a.cookie)).json();
 original.state.settings.teacherName='Changed';assert.equal((await f.send('/api/state','PUT',original,a.cookie)).status,200);
 const reset=await f.send('/api/demo/reset','POST',{stateId:'classroom'},a.cookie);assert.equal(reset.status,200);const result=await reset.json();assert.equal(result.revision,3);assert.notEqual(result.state.settings.teacherName,'Changed');
 assert.equal((await f.send('/api/state','PUT',original,a.cookie)).status,409);assert.equal((await(await f.send('/api/state','GET',undefined,b.cookie)).json()).revision,1);
 assert.equal((await f.send('/api/demo/reset','GET',undefined,a.cookie)).status,405);assert.equal((await f.send('/api/demo/reset','POST',{},a.cookie,{origin:'https://other.test'})).status,403);
 const owner=await f.login('owner@example.test',ownerProof);assert.equal((await f.send('/api/demo/reset','POST',{},owner.cookie)).status,403);f.ownerUnchanged();
});
test('demo cannot change shared credentials; logout removes only its own sandbox',async t=>{
 const f=fixture(t),a=await f.login(),b=await f.login();const authBefore={...f.db.prepare('SELECT * FROM auth_users WHERE id=?').get('demo')};
 assert.equal((await f.send('/api/auth/password','POST',{oldProof:demoProof,newProof:ownerProof,newSalt:ownerSalt},a.cookie)).status,403);assert.deepEqual({...f.db.prepare('SELECT * FROM auth_users WHERE id=?').get('demo')},authBefore);
 assert.equal((await f.send('/api/auth/logout','POST',{},a.cookie)).status,200);assert.equal((await f.send('/api/state','GET',undefined,a.cookie)).status,401);assert.equal((await f.send('/api/state','GET',undefined,b.cookie)).status,200);
 assert.equal(f.db.prepare("SELECT count(*) n FROM app_state WHERE id LIKE 'demo:%'").get().n,1);f.ownerUnchanged();
});
test('two-hour expiry blocks reads and next login cleans expired demo data while the owner stays signed in',async t=>{
 const f=fixture(t),owner=await f.login('owner@example.test',ownerProof),a=await f.login();f.advance(7201*1000);
 assert.equal((await f.send('/api/state','GET',undefined,a.cookie)).status,401);assert.equal((await f.send('/api/state','GET',undefined,owner.cookie)).status,200);
 assert.equal((await f.login()).response.status,200);assert.equal(f.db.prepare("SELECT count(*) n FROM app_state WHERE id LIKE 'demo:%'").get().n,1);f.ownerUnchanged();
});
test('demo attempt limits do not lock out the owner from the same address',async t=>{
 const f=fixture(t);for(let i=0;i<20;i++)assert.equal((await f.login('demo','0'.repeat(64))).response.status,401);assert.equal((await f.login()).response.status,429);assert.equal((await f.login('owner@example.test',ownerProof)).response.status,200);f.ownerUnchanged();
});
test('existing auth database gains the role column without changing owner credentials',()=>{
 const db=new DatabaseSync(':memory:');try{db.exec(readFileSync(new URL('../cloudflare/schema.sql',import.meta.url),'utf8').replace("  role TEXT NOT NULL DEFAULT 'owner' CHECK(role IN ('owner','demo')),\n",''));db.prepare('INSERT INTO auth_users(id,username,email,client_salt,verifier_salt,verifier,created_at) VALUES(?,?,?,?,?,?,?)').run('owner','truong','owner@example.test',ownerSalt,verifierSalt,ownerVerifier,'2026-11-19');db.exec(readFileSync(new URL('../cloudflare/migrations/002-demo-role.sql',import.meta.url),'utf8'));const user=db.prepare('SELECT * FROM auth_users').get();assert.equal(user.role,'owner');assert.equal(user.verifier,ownerVerifier);}finally{db.close();}
});
