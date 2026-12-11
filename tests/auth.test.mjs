import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createPasswordApp,passwordProof,passwordVerifier} from '../cloudflare/auth.js';
import {createWorker} from '../worker/index.js';
import {emptyState} from '../public/model.js';
const salt='a1'.repeat(16),verifierSalt='b2'.repeat(32),nextSalt='c3'.repeat(16);
const proof=await passwordProof('Initial password with plenty of entropy 9!',salt),nextProof=await passwordProof('My new personal password 2026!',nextSalt),verifier=await passwordVerifier(proof,verifierSalt);
function fixture({mustChange=0}={}) {
 const sqlite=new DatabaseSync(':memory:');sqlite.exec(readFileSync(new URL('../cloudflare/schema.sql',import.meta.url),'utf8'));
 sqlite.prepare('INSERT INTO auth_users (id,username,email,client_salt,verifier_salt,verifier,must_change_password,created_at) VALUES (?,?,?,?,?,?,?,?)').run('owner','truong','owner@example.test',salt,verifierSalt,verifier,mustChange,'2026-11-19T00:00:00Z');
 const DB={prepare(sql){return {bind(...params){return {async first(){return sqlite.prepare(sql).get(...params)||null},async run(){return {meta:{changes:sqlite.prepare(sql).run(...params).changes}}}}}}}};
 let clock=Date.parse('2026-11-19T00:00:00Z');
 const core=createWorker({'/index.html':{type:'text/html',body:'<h1>Private classroom</h1>'}});
 const app=createPasswordApp(core,{'/login.html':{type:'text/html',body:'<h1>Sign in</h1>'},'/auth.js':{type:'text/javascript',body:'/* no secrets */'}},{now:()=>clock});
 function req(path,method='GET',data,session='',patch={}){return new Request('https://classroom.test'+path,{method,headers:{origin:'https://classroom.test','content-type':'application/json','cf-connecting-ip':'192.0.2.1',...(session?{cookie:session}:{}),...patch},...(data!==undefined?{body:JSON.stringify(data)}:{})});}
 const send=async(path,method='GET',data,session='',patch={})=>{
  if(session&&((path==='/api/state'&&method==='PUT')||(path==='/api/demo/reset'&&method==='POST'))&&!('x-workspace-key' in patch)){
   const book=await(await app.fetch(req('/api/state','GET',undefined,session),{DB})).json();if(book.workspaceKey)patch={...patch,'x-workspace-key':book.workspaceKey};
  }
  return app.fetch(req(path,method,data,session,patch),{DB});
 };
 const login=async(email='owner@example.test',password=proof)=>{const response=await send('/api/auth/login','POST',{email,proof:password});return {response,cookie:response.headers.get('set-cookie')?.split(';')[0]}};
 return {sqlite,DB,app,req,send,login,setTime:value=>clock=value};
}
test('standalone protects data and pages even when Sites identity and fake session headers are supplied',async t=>{
 const f=fixture();t.after(()=>f.sqlite.close());
 assert.equal((await f.send('/')).status,302);assert.equal((await f.send('/login')).status,200);assert.equal((await f.send('/auth.js')).status,200);
 assert.equal((await f.send('/api/state','GET',undefined,'',{'oai-authenticated-user-id':'owner','cf-access-authenticated-user-email':'owner@example.test'})).status,401);
 assert.equal((await f.send('/api/state','GET',undefined,'__Host-lopcoyen='+'a'.repeat(64))).status,401);
 assert.equal((await f.send('/api/health')).status,200);
});
test('password options reveal only a salt and work factor; a stored verifier cannot be used to sign in',async t=>{
 const f=fixture();t.after(()=>f.sqlite.close());const r=await f.send('/api/auth/options');const options=await r.json();assert.deepEqual(options,{salt,iterations:600000});assert.equal(r.headers.get('cache-control'),'no-store');
 for(const [name,p] of [['owner@example.test','0'.repeat(64)],['truong',proof],['not-the-owner@example.test',proof],['owner@example.test',verifier]])assert.equal((await f.login(name,p)).response.status,401);
 const status=await(await f.send('/api/auth/status')).json();assert.deepEqual(status,{authenticated:false});
});
test('valid email or username creates an opaque, secure HttpOnly session and permits the existing state API',async t=>{
 const f=fixture();t.after(()=>f.sqlite.close());const {response,cookie}=await f.login(' OWNER@EXAMPLE.TEST ');assert.equal(response.status,200);assert.ok(cookie);
 assert.match(response.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict/);assert.equal(f.sqlite.prepare('SELECT token_hash FROM auth_sessions').get().token_hash.includes(cookie.split('=')[1]),false);
 assert.equal((await f.send('/api/state','PUT',{revision:0,state:emptyState()},cookie)).status,200);
 assert.equal((await(await f.send('/api/state','GET',undefined,cookie)).json()).revision,1);
 assert.equal((await f.send('/api/state','PUT',{revision:1,state:emptyState()},cookie,{origin:'https://attacker.test'})).status,403);
 assert.equal((await f.send('/login','GET',undefined,cookie)).status,302);
});
test('cross-site sign-in, sign-out and password changes are rejected before their mutations',async t=>{
 const f=fixture();t.after(()=>f.sqlite.close());
 for(const path of ['login','logout','password'])assert.equal((await f.send('/api/auth/'+path,'POST',{email:'owner@example.test',proof},'',{origin:'https://attacker.test'})).status,403);
 assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM auth_sessions').get().n,0);
});
test('initial account must change password before reading or writing the classroom',async t=>{
 const f=fixture({mustChange:1});t.after(()=>f.sqlite.close());const first=await f.login();assert.equal((await first.response.json()).mustChangePassword,true);
 assert.equal((await f.send('/api/state','GET',undefined,first.cookie)).status,403);
 assert.equal((await f.send('/api/state','PUT',{revision:0,state:emptyState()},first.cookie)).status,403);
 const changed=await f.send('/api/auth/password','POST',{oldProof:proof,newProof:nextProof,newSalt:nextSalt},first.cookie);assert.equal(changed.status,200);const newCookie=changed.headers.get('set-cookie').split(';')[0];
 assert.equal((await f.send('/api/state','GET',undefined,first.cookie)).status,401);assert.equal((await f.send('/api/state','GET',undefined,newCookie)).status,200);
 assert.equal((await f.login()).response.status,401);assert.equal((await f.login('owner@example.test',nextProof)).response.status,200);
 const row=f.sqlite.prepare('SELECT * FROM auth_users').get();assert.equal(row.must_change_password,0);assert.equal(row.password_version,2);assert.notEqual(row.verifier,nextProof);assert.equal(row.client_salt,nextSalt);
});
test('changing a password requires the current proof and invalidates every old session',async t=>{
 const f=fixture();t.after(()=>f.sqlite.close());const one=await f.login(),two=await f.login();
 assert.equal((await f.send('/api/auth/password','POST',{oldProof:'0'.repeat(64),newProof:nextProof,newSalt:nextSalt},one.cookie)).status,401);
 assert.equal((await f.send('/api/auth/password','POST',{oldProof:proof,newProof:nextProof,newSalt:nextSalt},one.cookie)).status,200);
 assert.equal((await f.send('/api/state','GET',undefined,two.cookie)).status,401);
});
test('logout revokes its session and expired sessions cannot read data',async t=>{
 const f=fixture();t.after(()=>f.sqlite.close());const one=await f.login(),two=await f.login();
 const out=await f.send('/api/auth/logout','POST',{},one.cookie);assert.equal(out.status,200);assert.match(out.headers.get('set-cookie'),/Max-Age=0/);
 assert.equal((await f.send('/api/state','GET',undefined,one.cookie)).status,401);assert.equal((await f.send('/api/state','GET',undefined,two.cookie)).status,200);
 f.setTime(Date.parse('2026-11-27T00:00:00Z'));assert.equal((await f.send('/api/state','GET',undefined,two.cookie)).status,401);
});
test('attempt limits persist in D1 and reset only when the window expires',async t=>{
 const f=fixture();t.after(()=>f.sqlite.close());for(let i=0;i<20;i++)assert.equal((await f.login('owner@example.test','0'.repeat(64))).response.status,401);
 const blocked=(await f.login()).response;assert.equal(blocked.status,429);assert.ok(Number(blocked.headers.get('retry-after'))>0);
 f.setTime(Date.parse('2026-11-19T00:16:00Z'));assert.equal((await f.login()).response.status,200);
});
test('malformed/large authentication payloads and HTTP cannot create sessions',async t=>{
 const f=fixture();t.after(()=>f.sqlite.close());assert.equal((await f.send('/api/auth/login','POST',{proof:'x'.repeat(5000)})).status,413);
 const req=new Request('http://classroom.test/api/auth/login',{method:'POST',headers:{origin:'http://classroom.test','content-type':'application/json'},body:JSON.stringify({email:'owner@example.test',proof})});assert.equal((await f.app.fetch(req,{DB:f.DB})).status,400);
 assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM auth_sessions').get().n,0);
});
test('legacy lopcoyen.truongdx.id.vn domain redirects permanently to hofuda.truongdx.id.vn',async t=>{
 const f=fixture();t.after(()=>f.sqlite.close());
 const res=await f.app.fetch(new Request('https://lopcoyen.truongdx.id.vn/login?password=1'),{DB:f.DB});
 assert.equal(res.status,301);
 assert.equal(res.headers.get('location'),'https://hofuda.truongdx.id.vn/login?password=1');
});
