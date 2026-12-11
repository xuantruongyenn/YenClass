import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createPasswordApp,passwordProof,passwordVerifier} from '../cloudflare/auth.js';
import {createWorker} from '../worker/index.js';
import {emptyState,generateSessions,setAttendance,createInvoice,recordPayment} from '../public/model.js';
const salt='a1'.repeat(16),nextSalt='c3'.repeat(16),verifierSalt='b2'.repeat(32);
const proof=await passwordProof('A private teacher account password!',salt),nextProof=await passwordProof('A new private teacher password!',nextSalt),verifier=await passwordVerifier(proof,verifierSalt);
function fixture(t) {
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec('PRAGMA foreign_keys=ON');db.exec(readFileSync(new URL('../cloudflare/schema.sql',import.meta.url),'utf8'));
 db.prepare('INSERT INTO auth_users(id,username,email,client_salt,verifier_salt,verifier,must_change_password,created_at) VALUES(?,?,?,?,?,?,0,?)').run('owner','truong','owner@example.test',salt,verifierSalt,verifier,'2026-11-19');
 const real=emptyState();real.classes.push({id:'legacy-class',name:'Owner historical class',days:[2],start:'17:00',end:'19:00',rate:100000});
 db.prepare('INSERT INTO app_state VALUES(?,?,102,?)').run('classroom',JSON.stringify(real),'2026-11-19T00:00:00Z');
 const ownerBook={...db.prepare("SELECT * FROM app_state WHERE id='classroom'").get()},ownerAuth={...db.prepare("SELECT * FROM auth_users WHERE id='owner'").get()};
 let failBatch=false,clock=Date.parse('2026-11-19T00:00:00Z');
 const DB={prepare(sql){return{bind(...params){return{sql,params,async first(){return db.prepare(sql).get(...params)||null},async run(){return{meta:{changes:db.prepare(sql).run(...params).changes}}}}}}},async batch(statements){db.exec('BEGIN');try{const values=statements.map(stmt=>{if(failBatch&&stmt.sql.startsWith('INSERT INTO app_state')){failBatch=false;throw new Error('Simulated storage failure');}return{meta:{changes:db.prepare(stmt.sql).run(...stmt.params).changes}}});db.exec('COMMIT');return values;}catch(e){db.exec('ROLLBACK');throw e;}}};
 const app=createPasswordApp(createWorker({}),{'/login.html':{type:'text/html',body:'Registration and login page'}},{now:()=>clock});
 const send=(path,method='GET',data,cookie='',headers={})=>app.fetch(new Request('https://teachers.test'+path,{method,headers:{origin:'https://teachers.test','content-type':'application/json','cf-connecting-ip':'192.0.2.1',cookie,...headers},...(data!==undefined?{body:JSON.stringify(data)}:{})}),{DB});
 const register=async(email='co.mai@edu.vn',extra={},headers={})=>{const response=await send('/api/auth/register','POST',{email,displayName:'Cô Mai',salt,proof,securityAnswers:['Minh An','THPT Chu Văn An','Cô Hương'],...extra},'',headers);return{response,cookie:response.headers.get('set-cookie')?.split(';')[0]}};
 const login=async(email='co.mai@edu.vn',p=proof)=>{const response=await send('/api/auth/login','POST',{email,proof:p});return{response,cookie:response.headers.get('set-cookie')?.split(';')[0]}};
 const book=async cookie=>{const r=await send('/api/state','GET',undefined,cookie);assert.equal(r.status,200);return r.json()};
 const save=(cookie,data,headers={})=>send('/api/state','PUT',data,cookie,{'x-workspace-key':data.workspaceKey,...headers});
 const untouched=()=>{assert.deepEqual({...db.prepare("SELECT * FROM app_state WHERE id='classroom'").get()},ownerBook);assert.deepEqual({...db.prepare("SELECT * FROM auth_users WHERE id='owner'").get()},ownerAuth);};
 return{db,app,DB,send,register,login,book,save,untouched,failNextBatch:()=>failBatch=true,advance:ms=>clock+=ms};
}
test('registration creates a complete private empty book and a secure session without modifying the original owner',async t=>{
 const f=fixture(t);assert.equal((await f.send('/register')).status,200);
 const a=await f.register(' Co.Mai@Edu.vn ');assert.equal(a.response.status,201);assert.match(a.response.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict; Max-Age=604800/);
 const data=await f.book(a.cookie);assert.equal(data.account.email,'co.mai@edu.vn');assert.equal(data.demoAccount,false);assert.equal(data.revision,1);assert.equal(data.state.classes.length,0);assert.equal(data.state.students.length,0);assert.equal(data.state.settings.teacherName,'Cô Mai');
 const account=f.db.prepare('SELECT * FROM teacher_accounts').get();assert.match(account.id,/^[a-f0-9-]{36}$/);assert.notEqual(account.verifier,proof);assert.equal(f.db.prepare('SELECT count(*) n FROM auth_users').get().n,1);assert.equal(f.db.prepare('SELECT count(*) n FROM auth_sessions').get().n,0);assert.equal(f.db.prepare('SELECT count(*) n FROM teacher_sessions').get().n,1);f.untouched();
});
test('teachers use all classroom and fee features while reads, writes and imported backups stay isolated',async t=>{
 const f=fixture(t),a=await f.register('co.mai@edu.vn'),b=await f.register('thay.nam@edu.vn');const first=await f.book(a.cookie),second=await f.book(b.cookie);
 first.state.classes.push({id:'main',name:'Class A',days:[2],start:'17:00',end:'19:00',rate:100000,startDate:'2026-11-01'});
 first.state.students.push({id:'pupil',name:'Pupil A',classId:'main',joinedAt:'2026-11-01',active:true});generateSessions(first.state,'2026-11');setAttendance(first.state,first.state.sessions[0].id,'pupil','present');const invoice=createInvoice(first.state,'pupil','2026-11');recordPayment(invoice,50000,'2026-11-19');
 assert.equal((await f.save(a.cookie,{...first,stateId:'classroom',userId:'owner'}, {'oai-authenticated-user-id':'owner'})).status,200);assert.equal((await f.book(a.cookie)).state.invoices[0].payments[0].amount,50000);assert.equal((await f.book(b.cookie)).state.classes.length,0);
 const imported=emptyState();imported.settings.teacherName='Imported book B';second.state=imported;assert.equal((await f.save(b.cookie,second)).status,200);assert.equal((await f.book(a.cookie)).state.classes[0].name,'Class A');f.untouched();
 const owner=await f.login('owner@example.test');assert.equal((await f.book(owner.cookie)).state.classes[0].name,'Owner historical class');
});
test('books persist across logins, devices and session expiry; revisions prevent overwriting changes',async t=>{
 const f=fixture(t),a=await f.register();const first=await f.book(a.cookie);first.state.settings.teacherName='Saved teacher book';assert.equal((await f.save(a.cookie,first)).status,200);
 const another=await f.login('CO.MAI@EDU.VN');assert.equal(another.response.status,200);assert.equal((await f.book(another.cookie)).state.settings.teacherName,'Saved teacher book');assert.equal((await f.save(another.cookie,first)).status,409);
 await f.send('/api/auth/logout','POST',{},a.cookie);assert.equal((await f.send('/api/state','GET',undefined,a.cookie)).status,401);assert.equal((await f.book(another.cookie)).revision,2);
 f.advance(8*86400*1000);assert.equal((await f.send('/api/state','GET',undefined,another.cookie)).status,401);const next=await f.login();assert.equal((await f.book(next.cookie)).state.settings.teacherName,'Saved teacher book');f.untouched();
});
test('stale tabs cannot write one account book into another account after its cookie changes',async t=>{
 const f=fixture(t),a=await f.register('co.mai@edu.vn'),b=await f.register('thay.nam@edu.vn');const first=await f.book(a.cookie),second=await f.book(b.cookie);assert.equal(first.revision,second.revision);
 first.state.settings.teacherName='Stale tab A';const stale=await f.save(b.cookie,first);assert.equal(stale.status,409);assert.equal((await stale.json()).code,'workspace_changed');assert.equal((await f.book(b.cookie)).revision,1);
 assert.equal((await f.send('/api/state','PUT',second,b.cookie)).status,409);
 const owner=await f.login('owner@example.test');assert.equal((await f.save(owner.cookie,first)).status,409);assert.equal((await f.send('/api/demo/reset','POST',{},a.cookie,{'x-workspace-key':first.workspaceKey})).status,403);f.untouched();
});
test('client-supplied identity and demo flags cannot claim the original owner or change account privileges',async t=>{
 const f=fixture(t),a=await f.register('new.teacher@edu.vn',{id:'owner',role:'demo',auth_source:'legacy',stateId:'classroom',must_change_password:1});assert.equal(a.response.status,201);assert.equal((await f.book(a.cookie)).state.classes.length,0);
 const status=await(await f.send('/api/auth/status','GET',undefined,a.cookie)).json();assert.equal(status.demoAccount,false);assert.equal(status.mustChangePassword,false);
 assert.equal((await f.send('/api/state?userId=owner&stateId=classroom','GET',undefined,a.cookie,{'oai-authenticated-user-id':'owner'})).status,200);f.untouched();
});
test('password changes and logout affect only that teacher and use the correct password salt',async t=>{
 const f=fixture(t),a=await f.register(),b=await f.login(),owner=await f.login('owner@example.test');
 assert.equal((await(await f.send('/api/auth/options?email=CO.MAI@EDU.VN')).json()).salt,salt);
 assert.equal((await f.send('/api/auth/password','POST',{oldProof:proof,newProof:nextProof,newSalt:nextSalt},a.cookie)).status,200);
 assert.equal((await f.send('/api/state','GET',undefined,b.cookie)).status,401);assert.equal((await f.login()).response.status,401);const changed=await f.login('co.mai@edu.vn',nextProof);assert.equal(changed.response.status,200);
 assert.equal((await(await f.send('/api/auth/options?email=co.mai@edu.vn')).json()).salt,nextSalt);assert.equal((await f.book(owner.cookie)).revision,102);await f.send('/api/auth/logout','POST',{},changed.cookie);assert.equal(f.db.prepare("SELECT count(*) n FROM app_state WHERE id LIKE 'teacher:%'").get().n,1);f.untouched();
});
test('registration enforces origin, input limits, reserved identifiers and uniqueness across old and new accounts',async t=>{
 const f=fixture(t);assert.equal((await f.register('co.mai@edu.vn',{}, {origin:'https://other.test'})).response.status,403);
 for(const [email,extra] of [['x',{}],['a; DROP TABLE auth_users',{}],['owner',{}],['demo',{}],['a'.repeat(120)+'@x.vn',{}],['co.mai@edu.vn',{displayName:''}],['co.mai@edu.vn',{salt:'bad'}],['co.mai@edu.vn',{proof:'0'.repeat(64)}],['co.mai@edu.vn',{securityAnswers:['a','b']}]])assert.equal((await f.register(email,extra)).response.status,400);
 assert.equal((await f.register('owner@example.test')).response.status,409);assert.equal((await f.register()).response.status,201);assert.equal((await f.register('CO.MAI@EDU.VN')).response.status,409);
 assert.equal((await f.send('/api/auth/register','POST',{proof:'a'.repeat(5000)})).status,413);assert.equal(f.db.prepare('SELECT count(*) n FROM teacher_accounts').get().n,1);f.untouched();
});
test('failed registration rolls back the account, book and session together and can safely retry',async t=>{
 const f=fixture(t);f.failNextBatch();assert.equal((await f.register()).response.status,503);assert.equal(f.db.prepare('SELECT count(*) n FROM teacher_accounts').get().n,0);assert.equal(f.db.prepare('SELECT count(*) n FROM teacher_sessions').get().n,0);assert.equal(f.db.prepare("SELECT count(*) n FROM app_state WHERE id LIKE 'teacher:%'").get().n,0);assert.equal((await f.register()).response.status,201);f.untouched();
});
test('concurrent registrations for the same name create exactly one account and one book',async t=>{
 const f=fixture(t);const results=await Promise.all([f.register('same.teacher@edu.vn'),f.register('SAME.TEACHER@EDU.VN')]);assert.deepEqual(results.map(r=>r.response.status).sort(),[201,409]);assert.equal(f.db.prepare('SELECT count(*) n FROM teacher_accounts').get().n,1);assert.equal(f.db.prepare('SELECT count(*) n FROM teacher_sessions').get().n,1);f.untouched();
});
test('registration limits do not block existing logins and reset when the signup window expires',async t=>{
 const f=fixture(t);for(let i=0;i<5;i++)assert.equal((await f.register('teacher'+i+'@edu.vn')).response.status,201);const limited=await f.register('one.more@edu.vn');assert.equal(limited.response.status,429);assert.ok(Number(limited.response.headers.get('retry-after'))>0);assert.equal((await f.login('owner@example.test')).response.status,200);assert.equal((await f.login('teacher0@edu.vn')).response.status,200);f.advance(3601*1000);assert.equal((await f.register('one.more@edu.vn')).response.status,201);f.untouched();
});
test('registration browser sends a derived proof, opens the new account, and password changes use that account salt',async t=>{
 const f=fixture(t),elements=new Map();let cookie='',destination='',requests=[];
 function node(){return{hidden:true,textContent:'',elements:{},events:{},addEventListener(type,fn){this.events[type]=fn},reset(){},disabled:false};}
 const document={title:'',querySelector(selector){if(!elements.has(selector))elements.set(selector,node());return elements.get(selector)},querySelectorAll(){return[]}};
 const fetch=async(path,options={})=>{requests.push({path,options});const r=await f.send(path,options.method||'GET',options.body?JSON.parse(options.body):undefined,cookie);const next=r.headers.get('set-cookie');if(next)cookie=next.split(';')[0];return r;};
 const source=readFileSync(new URL('../cloudflare/public/auth.js',import.meta.url),'utf8').replace(/\binit\(\);\s*$/,'')+'\nglobalThis.harness={init};';
 const context=vm.createContext({document,fetch,location:{href:'https://teachers.test/register',replace(value){destination=value}},crypto,TextEncoder,Uint8Array,URL,Array,encodeURIComponent});vm.runInContext(source,context);await context.harness.init();assert.equal(elements.get('#register-form').hidden,false);assert.equal(elements.get('#login-form').hidden,true);
 const form=elements.get('#register-form');form.elements={displayName:{value:'Thầy Nam'},email:{value:'thay.nam@edu.vn'},password:{value:'A browser registration password!'},confirmPassword:{value:'A browser registration password!'},sq1:{value:'Minh An'},sq2:{value:'THPT Chu Văn An'},sq3:{value:'Cô Hương'}};
 await form.events.submit({preventDefault(){},currentTarget:form});assert.equal(destination,'/');assert.equal((await f.book(cookie)).state.settings.teacherName,'Thầy Nam');const body=JSON.parse(requests.find(x=>x.path==='/api/auth/register').options.body);assert.match(body.proof,/^[a-f0-9]{64}$/);assert.equal('password' in body,false);
 context.location.href='https://teachers.test/login?password=1';await context.harness.init();const passwordForm=elements.get('#password-form');passwordForm.elements={oldPassword:{value:'A browser registration password!'},newPassword:{value:'The replacement browser password!'},confirmPassword:{value:'The replacement browser password!'}};
 await passwordForm.events.submit({preventDefault(){},currentTarget:passwordForm});assert.ok(requests.some(x=>x.path==='/api/auth/options?email=thay.nam%40edu.vn'));const opts=await(await f.send('/api/auth/options?email=thay.nam@edu.vn')).json();const p=await passwordProof('The replacement browser password!',opts.salt);assert.equal((await f.login('thay.nam@edu.vn',p)).response.status,200);f.untouched();
});
