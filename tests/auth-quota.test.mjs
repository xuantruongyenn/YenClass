import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createAuthState} from '../cloudflare/auth-state.js';
import {createPasswordApp,passwordProof,passwordVerifier} from '../cloudflare/auth.js';
import {createWorker} from '../worker/index.js';
import {sqliteD1} from './helpers/sqlite-d1.mjs';
import {emptyState} from '../public/model.js';
import {createShowcaseState} from '../cloudflare/demo.js';
import {createBookStore,newBookStatements} from '../worker/relational.js';
import {configuredQuota,databaseQuota} from '../worker/quota.js';
const quotaMessage="Your account has exceeded D1's free tier daily row write limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.";
const salt='a1'.repeat(16),serverSalt='b2'.repeat(32),proof=await passwordProof('A private quota regression password!',salt),verifier=await passwordVerifier(proof,serverSalt);
function sqlAdapter(db){return{exec(sql,...params){if(sql.startsWith('CREATE TABLE')){db.exec(sql);return{toArray:()=>[]};}const q=db.prepare(sql),rows=q.columns().length?q.all(...params):(q.run(...params),[]);return{toArray:()=>rows};}};}
function service(t){const shards=new Map();function store(key){if(!shards.has(key)){const db=new DatabaseSync(':memory:');t.after(()=>db.close());shards.set(key,{db,state:createAuthState(sqlAdapter(db))});}return shards.get(key).state;}return{shards,reserveAttempt:async value=>store('rate:'+value.key).reserveAttempt(value),createSession:async(value,time)=>store('sessions:'+value.token_hash[0]).createSession(value,time),getSession:async(hash,time)=>store('sessions:'+hash[0]).getSession(hash,time),revokeSession:async(hash,expiresAt)=>store('sessions:'+hash[0]).revokeSession(hash,expiresAt)};}
async function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(readFileSync(new URL('../cloudflare/schema.sql',import.meta.url),'utf8'));
 const insert=db.prepare('INSERT INTO auth_users(id,username,email,role,client_salt,verifier_salt,verifier,must_change_password,created_at) VALUES(?,?,?,?,?,?,?,0,?)');insert.run('owner','truong','owner@example.test','owner',salt,serverSalt,verifier,'2026-11-19');insert.run('demo','demo','demo@example.test','demo',salt,serverSalt,verifier,'2026-11-19');
 const raw=sqliteD1(db),state=emptyState();state.classes.push({id:'owner-class',name:'Preserved real class',days:[2],start:'17:00',end:'19:00',rate:100000});await raw.batch(newBookStatements(raw,'classroom',state,102));
 let blocked=true,writesAttempted=0,time=Date.parse('2026-11-19T12:00:00Z');const AUTH_STORE=service(t),DB={prepare(sql){const obj=raw.prepare(sql);return{bind(...params){const stmt=obj.bind(...params);return{...stmt,async run(){if(blocked&&/^(?:INSERT|DELETE|UPDATE)/.test(sql)){writesAttempted++;throw new Error(quotaMessage);}return stmt.run();},async first(){if(blocked&&/^(?:INSERT|DELETE|UPDATE)/.test(sql)){writesAttempted++;throw new Error(quotaMessage);}return stmt.first();}}}}},async batch(statements){if(blocked&&statements.some(s=>/^(?:INSERT|DELETE|UPDATE)/.test(s.sql))){writesAttempted++;throw new Error(quotaMessage);}return raw.batch(statements);}};
 const app=createPasswordApp(createWorker({}, {storage:'auto'}),{}, {now:()=>time,makeDemoState:()=>createShowcaseState('2026-11-19')}),env={DB,AUTH_STORE,D1_WRITE_BLOCKED_UNTIL:String(Date.parse('2026-11-20T00:00:00Z')/1000)};
 const send=(path,method='GET',data,cookie='',headers={})=>app.fetch(new Request('https://quota.test'+path,{method,headers:{origin:'https://quota.test','content-type':'application/json',cookie,...headers},...(data===undefined?{}:{body:JSON.stringify(data)})}),env);
 const login=async(username='truong',p=proof)=>{const response=await send('/api/auth/login','POST',{username,proof:p});return{response,cookie:response.headers.get('set-cookie')?.split(';')[0]}};
 return{db,env,AUTH_STORE,send,login,original:state,raw,getWrites:()=>writesAttempted,unblock(){blocked=false;time=Date.parse('2026-11-20T00:01:00Z')},advance:ms=>time+=ms};
}
test('real login, session lookup, read and logout succeed while every D1 write is blocked',async t=>{
 const f=await fixture(t),one=await f.login(),two=await f.login();assert.equal(one.response.status,200);assert.ok(one.cookie);assert.match(one.response.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict/);const book=await(await f.send('/api/state?paged=1','GET',undefined,one.cookie)).json();assert.equal(book.revision,102);assert.equal(book.readOnly,true);const pages=await(await f.send('/api/state/parts?revision=102&offset=0','GET',undefined,one.cookie)).json();assert.ok(pages.parts.length);assert.equal((await f.send('/api/auth/logout','POST',{},one.cookie)).status,200);assert.equal((await f.send('/api/auth/status','GET',undefined,one.cookie)).status,200);assert.equal((await(await f.send('/api/auth/status','GET',undefined,one.cookie)).json()).authenticated,false);assert.equal((await(await f.send('/api/auth/status','GET',undefined,two.cookie)).json()).authenticated,true);assert.equal(f.getWrites(),0);assert.deepEqual((await createBookStore(f.raw,'auto').read('classroom')).state,f.original);
});
test('quota response stops saves, signup and password changes without changing credentials or book revision',async t=>{
 const f=await fixture(t),one=await f.login(),book=await(await f.send('/api/state?paged=1','GET',undefined,one.cookie)).json();const r=await f.send('/api/state','PATCH',{revision:102,root:emptyState(),changes:[]},one.cookie,{'x-workspace-key':book.workspaceKey});assert.equal(r.status,503);const body=await r.json();assert.equal(body.code,'d1_write_limit');assert.match(body.error,/07:00.*20[\/-]11/);assert.ok(Number(r.headers.get('retry-after'))>0);assert.equal((await f.send('/api/auth/register','POST',{username:'new.teacher',displayName:'Test',salt,proof})).status,503);assert.equal((await f.send('/api/auth/password','POST',{},one.cookie)).status,503);assert.equal(f.getWrites(),0);assert.equal(f.db.prepare("SELECT revision FROM classroom_books WHERE id='classroom'").get().revision,102);assert.equal(f.db.prepare("SELECT password_version FROM auth_users WHERE id='owner'").get().password_version,1);
});
test('wrong passwords are rejected and failed attempts remain limited independently of D1',async t=>{
 const f=await fixture(t);for(let i=0;i<20;i++)assert.equal((await f.login('truong','0'.repeat(64))).response.status,401);assert.equal((await f.login()).response.status,429);assert.equal((await f.login('demo')).response.status,200);assert.equal(f.getWrites(),0);
});
test('demo can log in and preview sample data during quota exhaustion without writing a demo book',async t=>{
 const f=await fixture(t),demo=await f.login('demo');assert.equal(demo.response.status,200);const book=await(await f.send('/api/state?paged=1','GET',undefined,demo.cookie)).json();assert.equal(book.state.students.length,18);assert.equal(book.readOnly,true);assert.equal(book.demoAccount,true);assert.equal(f.db.prepare("SELECT count(*) n FROM classroom_books WHERE id LIKE 'demo:%'").get().n,0);assert.equal((await f.send('/api/auth/logout','POST',{},demo.cookie)).status,200);assert.equal(f.getWrites(),0);
});
test('writes unlock automatically after midnight UTC and old password versions cannot use durable sessions',async t=>{
 const f=await fixture(t),one=await f.login();f.unblock();const book=await(await f.send('/api/state?paged=1','GET',undefined,one.cookie)).json();assert.equal(book.readOnly,undefined);const next=structuredClone(f.original);next.settings.teacherName='Can save again';const r=await f.send('/api/state','PUT',{revision:102,state:next},one.cookie,{'x-workspace-key':book.workspaceKey});assert.equal(r.status,200);f.db.prepare("UPDATE auth_users SET password_version=2 WHERE id='owner'").run();assert.equal((await(await f.send('/api/auth/status','GET',undefined,one.cookie)).json()).authenticated,false);
});
test('legacy D1 sessions can be revoked without deleting their D1 row when the quota is exhausted',async t=>{
 const f=await fixture(t),token='1'.repeat(64),hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))).toString('hex');f.db.prepare('INSERT INTO auth_sessions VALUES(?,?,?,?,?)').run(hash,'owner',1,0,Date.parse('2026-11-25')/1000);const cookie='__Host-lopcoyen='+token;assert.equal((await(await f.send('/api/auth/status','GET',undefined,cookie)).json()).authenticated,true);assert.equal((await f.send('/api/auth/logout','POST',{},cookie)).status,200);assert.equal((await(await f.send('/api/auth/status','GET',undefined,cookie)).json()).authenticated,false);assert.equal(f.db.prepare('SELECT count(*) n FROM auth_sessions').get().n,1);assert.equal(f.getWrites(),0);
});
test('durable auth state survives object recreation and expiry is enforced',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());const sql=sqlAdapter(db),a=createAuthState(sql),hash='a'.repeat(64);a.createSession({token_hash:hash,user_id:'owner',source:'legacy',password_version:1,expires_at:1000},100);const b=createAuthState(sql);assert.equal(b.getSession(hash,200).user_id,'owner');assert.equal(b.getSession(hash,1000),null);assert.equal(b.reserveAttempt({key:'ip',time:100,limit:1,window:60}),0);assert.equal(b.reserveAttempt({key:'ip',time:101,limit:1,window:60}),59);assert.equal(b.reserveAttempt({key:'ip',time:160,limit:1,window:60}),0);assert.throws(()=>b.createSession({token_hash:'bad'},100),/Invalid/);
});
test('only real write-limit errors are classified as quota and the block expires by time',()=>{
 const time=Date.parse('2026-11-19T12:00:00Z')/1000,limit=databaseQuota(new Error(quotaMessage),time);assert.equal(limit.writeBlockedUntil,Date.parse('2026-11-20T00:00:00Z')/1000);assert.equal(databaseQuota(new Error('database unavailable'),time),null);assert.equal(configuredQuota({D1_WRITE_BLOCKED_UNTIL:limit.writeBlockedUntil},limit.writeBlockedUntil),null);
});
