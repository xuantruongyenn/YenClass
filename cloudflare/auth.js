import {configuredQuota,databaseQuota} from '../worker/quota.js';
import {emptyState} from '../public/model.js';
/** Password stretching runs in the browser; the server stores only a salted proof verifier.
 * PBKDF2-SHA256 (600,000 rounds) protects against offline password guessing. A stolen
 * verifier is not accepted as a login proof. Passwords/proofs never enter logs or storage.
 */
export const PASSWORD_ITERATIONS = 600000;
const COOKIE = '__Host-lopcoyen';
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const DEMO_SESSION_SECONDS = 2 * 60 * 60;
const demoStateId = user => 'demo:'+user.token_hash;
// The original owner keeps exactly the same book. Every other real account is scoped by its verified ID.
const realStateId = user => user.auth_source!=='teacher'&&user.id==='owner'?'classroom':'teacher:'+user.id;
const sessionTable = user => user.auth_source==='teacher'?'teacher_sessions':'auth_sessions';
const accountTable = user => user.auth_source==='teacher'?'teacher_accounts':'auth_users';
const teacherFields = "*, 'teacher' AS role, 0 AS must_change_password, 'teacher' AS auth_source";

const hex = bytes => Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
const unhex = value => Uint8Array.from(value.match(/../g),x=>parseInt(x,16));
const randomHex = length => hex(crypto.getRandomValues(new Uint8Array(length)));
const validHex = (value,length) => typeof value==='string'&&value.length===length&&/^[a-f0-9]+$/.test(value);
const sha256 = async value => hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));
export const passwordVerifier = (proof,salt) => sha256(salt+':'+proof);
export async function passwordProof(password,salt) {
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:unhex(salt),iterations:PASSWORD_ITERATIONS},key,256));
}
async function equalVerifier(a,b) {
  if(!validHex(a,64)||!validHex(b,64))return false;
  const key=await crypto.subtle.importKey('raw',new Uint8Array(32).fill(1),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
  const tag=await crypto.subtle.sign('HMAC',key,unhex(a));
  return crypto.subtle.verify('HMAC',key,tag,unhex(b));
}
const cookieValue=request=>{const value=request.headers.get('cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith(COOKIE+'='))?.slice(COOKIE.length+1);return validHex(value,64)?value:null;};
const cookie=(token,maxAge=SESSION_SECONDS)=>`${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
const headers={'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','x-frame-options':'DENY','referrer-policy':'same-origin'};
const json=(body,status=200,extra={})=>new Response(JSON.stringify(body),{status,headers:{...headers,...extra}});
async function bodyJSON(request) {
  if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))throw Object.assign(new Error('Định dạng không hợp lệ.'),{status:415});
  if(Number(request.headers.get('content-length'))>4096)throw Object.assign(new Error('Dữ liệu đăng nhập quá lớn.'),{status:413});
  const reader=request.body?.getReader();if(!reader)throw Object.assign(new Error('Thiếu dữ liệu.'),{status:400});
  let raw='',size=0;const decoder=new TextDecoder();
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();throw Object.assign(new Error('Dữ liệu đăng nhập quá lớn.'),{status:413});}raw+=decoder.decode(value,{stream:true});}raw+=decoder.decode();return JSON.parse(raw);}catch(e){if(e.status)throw e;throw Object.assign(new Error('Dữ liệu không hợp lệ.'),{status:400});}finally{reader.releaseLock();}
}
const PUBLIC_PAGES={'/gioi-thieu':'/landing.html','/huong-dan':'/guide.html','/bao-mat':'/privacy.html'};
const TEMPLATE_ASSETS=new Set(['/landing.html','/guide.html','/privacy.html','/404.html']);
const PRIVATE_APP_PATHS=new Set(['/index.html','/app.js','/model.js','/style.css','/persistence.js']);
const publicCsp="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const assetResponse=(asset,request,path,{status=200,cache='no-store',extra={}}={})=>{
  const body=request.method==='HEAD'?null:asset.encoding==='base64'?Uint8Array.from(atob(asset.body),c=>c.charCodeAt(0)):asset.body;
  return new Response(body,{status,headers:{...headers,'cache-control':cache,'content-type':asset.type,'content-security-policy':publicCsp,...extra}});
};
export function createPasswordApp(core,authAssets,{now=()=>Date.now(),makeDemoState}={}) {
  async function currentUser(request,DB,time,auth) {
    const token=cookieValue(request);if(!token)return null;
    const tokenHash=await sha256(token);
    if(auth){
      const session=await auth.getSession(tokenHash,time);if(session?.revoked)return null;
      if(session){const row=session.source==='teacher'?await DB.prepare('SELECT '+teacherFields+' FROM teacher_accounts WHERE id=? AND password_version=?').bind(session.user_id,session.password_version).first():await DB.prepare('SELECT * FROM auth_users WHERE id=? AND password_version=?').bind(session.user_id,session.password_version).first();return row?{...row,auth_source:session.source,token_hash:tokenHash,expires_at:session.expires_at,session_store:'durable'}:null;}
    }
    const row=await DB.prepare('SELECT u.*, s.token_hash, s.expires_at FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id AND u.password_version=s.password_version WHERE s.token_hash=? AND s.expires_at>?').bind(await sha256(token),time).first();
    if(row)return {...row,auth_source:'legacy'};
    return await DB.prepare("SELECT u.*, 'teacher' AS role, 0 AS must_change_password, 'teacher' AS auth_source, s.token_hash, s.expires_at FROM teacher_sessions s JOIN teacher_accounts u ON u.id=s.user_id AND u.password_version=s.password_version WHERE s.token_hash=? AND s.expires_at>?").bind(await sha256(token),time).first()||null;
  }
  async function findAccount(DB,login) {
    const legacy=await DB.prepare('SELECT * FROM auth_users WHERE lower(username)=? OR lower(email)=?').bind(login,login).first();
    return legacy?{...legacy,auth_source:'legacy'}:await DB.prepare('SELECT '+teacherFields+' FROM teacher_accounts WHERE username=? COLLATE NOCASE').bind(login).first();
  }
  async function newSession(DB,user,time,auth,quota) {
    const store=core.bookStore(DB);
    const token=randomHex(32);
    const tokenHash=await sha256(token),ttl=user.role==='demo'?DEMO_SESSION_SECONDS:SESSION_SECONDS;
    if(!auth){await store.cleanExpired(time);
    await DB.prepare("DELETE FROM app_state WHERE id IN (SELECT 'demo:'||token_hash FROM auth_sessions WHERE expires_at<=?) AND id NOT IN(SELECT id FROM classroom_books WHERE ready=1)").bind(time).run();
    await DB.prepare('DELETE FROM auth_sessions WHERE expires_at<=?').bind(time).run();
    await DB.prepare('DELETE FROM teacher_sessions WHERE expires_at<=?').bind(time).run();}
    if(user.role==='demo'&&!quota) {
      if(!makeDemoState)throw new Error('Demo seed is not configured');
      const statements=await store.createStatements('demo:'+tokenHash,makeDemoState(),1,new Date(now()).toISOString(),time+ttl);if(statements.length===1)await statements[0].run();else await DB.batch(statements);
    }
    if(auth)await auth.createSession({token_hash:tokenHash,user_id:user.id,source:user.auth_source==='teacher'?'teacher':'legacy',password_version:user.password_version,expires_at:time+ttl},time);
    else await DB.prepare('INSERT INTO '+sessionTable(user)+' (token_hash,user_id,password_version,created_at,expires_at) VALUES (?,?,?,?,?)').bind(tokenHash,user.id,user.password_version,time,time+ttl).run();
    return cookie(token,ttl);
  }
  async function reserveAttempt(DB,key,time,limit,window=900,auth) {
    if(auth)return auth.reserveAttempt({key,time,limit,window});
    const row=await DB.prepare('INSERT INTO auth_rate_limits (key,count,reset_at) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN reset_at<=? THEN 1 ELSE count+1 END, reset_at=CASE WHEN reset_at<=? THEN excluded.reset_at ELSE reset_at END RETURNING count,reset_at').bind(key,time+window,time,time).first();
    return row.count>limit?row.reset_at-time:0;
  }
  return {async fetch(request,env,ctx) {
    const url=new URL(request.url),path=url.pathname,time=Math.floor(now()/1000),DB=env?.DB,auth=env?.AUTH_STORE,quota=configuredQuota(env,time);
    if(url.hostname.toLowerCase()==='lopcoyen.truongdx.id.vn'){
      const target=new URL(request.url);target.protocol='https:';target.hostname='hofuda.truongdx.id.vn';
      return new Response(null,{status:301,headers:{location:target.toString(),'cache-control':'no-store','x-content-type-options':'nosniff'}});
    }
    if(url.protocol!=='https:')return json({error:'Vui lòng sử dụng HTTPS.'},400);
    if(path==='/api/health')return core.fetch(request,env,ctx);
    if(['GET','HEAD'].includes(request.method)) {
      const pageKey=PUBLIC_PAGES[path];
      if(pageKey&&authAssets[pageKey])return assetResponse(authAssets[pageKey],request,path,{cache:'public, max-age=300'});
      if(authAssets[path]&&!TEMPLATE_ASSETS.has(path)){
        const cache=path==='/sw.js'?'no-cache':/\.(png|svg|webmanifest)$/.test(path)?'public, max-age=86400':/\.(css|txt|xml)$/.test(path)&&path!=='/auth.css'?'public, max-age=3600':'no-store';
        const extra=path==='/sw.js'?{'service-worker-allowed':'/'}:{};
        return assetResponse(authAssets[path],request,path,{cache,extra});
      }
      if(path==='/'&&!cookieValue(request)&&authAssets['/landing.html'])return assetResponse(authAssets['/landing.html'],request,path,{cache:'no-store',extra:{vary:'Cookie'}});
    }
    if(!DB)return json({error:'Chưa kết nối database.'},503);
    try {
      if(path.startsWith('/api/auth/')) {
        if(!['GET','POST'].includes(request.method))return json({error:'Phương thức không hợp lệ.'},405);
        if(request.method==='POST'&&request.headers.get('origin')!==url.origin)return json({error:'Yêu cầu không hợp lệ. Hãy tải lại trang.'},403);
        if(path==='/api/auth/options'&&request.method==='GET') {
          const login=(url.searchParams.get('username')||'').trim().toLowerCase();
          const owner=login?await findAccount(DB,login):await DB.prepare('SELECT client_salt FROM auth_users WHERE id=?').bind('owner').first();
          return json({salt:owner?.client_salt||'0'.repeat(32),iterations:PASSWORD_ITERATIONS});
        }
        if(path==='/api/auth/register'&&request.method==='POST') {
          if(await currentUser(request,DB,time,auth))return json({error:'Hãy đăng xuất trước khi tạo tài khoản khác.'},409);
          if(quota)return json(quota,503,{'retry-after':String(quota.writeBlockedUntil-time)});
          const data=await bodyJSON(request),username=typeof data?.username==='string'?data.username.trim().toLowerCase():'',displayName=typeof data?.displayName==='string'?data.displayName.trim():'';
          if(!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)||['owner','admin','administrator','root','system','demo'].includes(username))return json({error:'Tên đăng nhập cần 3–32 ký tự: chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang. Hãy chọn tên khác nếu tên này được dành riêng.'},400);
          if(!displayName||displayName.length>80||/[\u0000-\u001f\u007f]/.test(displayName))return json({error:'Nhập tên thầy/cô từ 1 đến 80 ký tự.'},400);
          if(!validHex(data?.salt,32)||!validHex(data?.proof,64)||/^0+$/.test(data.proof))return json({error:'Thông tin mật khẩu không hợp lệ. Hãy tải lại trang.'},400);
          const ip=request.headers.get('cf-connecting-ip')||'unknown';
          if(!auth)await DB.prepare('DELETE FROM auth_rate_limits WHERE reset_at<=?').bind(time).run();
          const retry=Math.max(...await Promise.all([reserveAttempt(DB,'signup:ip:'+await sha256(ip),time,5,3600,auth),reserveAttempt(DB,'signup:global',time,100,3600,auth)]));
          if(retry>0)return json({error:'Đã tạo hoặc thử tạo nhiều tài khoản. Vui lòng thử lại sau.',retryAfter:retry},429,{'retry-after':String(retry)});
          if(await findAccount(DB,username))return json({error:'Tên đăng nhập đã có người sử dụng. Hãy chọn tên khác.'},409);
          const id=crypto.randomUUID(),createdAt=new Date(now()).toISOString(),verifierSalt=randomHex(32),verifier=await passwordVerifier(data.proof,verifierSalt),token=randomHex(32);
          const state=emptyState();state.settings={...state.settings,teacherName:displayName,name:'Sổ lớp của '+displayName};
          try {
            // D1 batch is a transaction: account, private book and session commit together.
            await DB.batch([
              DB.prepare('INSERT INTO teacher_accounts (id,username,client_salt,verifier_salt,verifier,created_at) VALUES (?,?,?,?,?,?)').bind(id,username,data.salt,verifierSalt,verifier,createdAt),
              ...await core.bookStore(DB).createStatements('teacher:'+id,state,1,createdAt),
              DB.prepare('INSERT INTO teacher_sessions (token_hash,user_id,password_version,created_at,expires_at) VALUES (?,?,1,?,?)').bind(await sha256(token),id,time,time+SESSION_SECONDS)
            ]);
          }catch(error){if(await findAccount(DB,username))return json({error:'Tên đăng nhập đã có người sử dụng. Hãy chọn tên khác.'},409);throw error;}
          return json({ok:true,username,mustChangePassword:false},201,{'set-cookie':cookie(token)});
        }
        if(path==='/api/auth/login'&&request.method==='POST') {
          const data=await bodyJSON(request),ip=request.headers.get('cf-connecting-ip')||'unknown';
          if(!auth)await DB.prepare('DELETE FROM auth_rate_limits WHERE reset_at<=?').bind(time).run();
          const login=typeof data?.username==='string'?data.username.trim().toLowerCase():'';
          const owner=await findAccount(DB,login);
          const bucket=owner?.role==='demo'?'demo':owner?.id||'unknown';
          const delays=await Promise.all([reserveAttempt(DB,'ip:'+bucket+':'+await sha256(ip),time,20,900,auth),reserveAttempt(DB,'account:'+bucket,time,owner?.role==='demo'?1000:100,900,auth)]);
          const retry=Math.max(...delays);if(retry>0)return json({error:'Đã thử đăng nhập quá nhiều lần. Vui lòng thử lại sau.',retryAfter:retry},429,{'retry-after':String(retry)});
          const proof=validHex(data?.proof,64)?data.proof:'0'.repeat(64);
          const candidate=await passwordVerifier(proof,owner?.verifier_salt||'0'.repeat(64));
          const correct=await equalVerifier(candidate,owner?.verifier||'0'.repeat(64));
          if(!owner||!correct||![owner.username.toLowerCase(),owner.email?.toLowerCase()].includes(login))return json({error:'Tên đăng nhập hoặc mật khẩu không đúng.'},401);
          if(!auth)await DB.prepare('DELETE FROM auth_rate_limits WHERE key=?').bind('ip:'+bucket+':'+await sha256(ip)).run();
          return json({ok:true,mustChangePassword:Boolean(owner.must_change_password)},200,{'set-cookie':await newSession(DB,owner,time,auth,quota)});
        }
        const user=await currentUser(request,DB,time,auth);
        if(path==='/api/auth/status'&&request.method==='GET')return json(user?{authenticated:true,username:user.username,demoAccount:user.role==='demo',mustChangePassword:Boolean(user.must_change_password)}:{authenticated:false});
        if(path==='/api/auth/logout'&&request.method==='POST') {
          if(user?.role==='demo'&&!quota)await core.bookStore(DB).erase(demoStateId(user));
          if(user&&auth)await auth.revokeSession(user.token_hash,user.expires_at);
          else if(user)await DB.prepare('DELETE FROM '+sessionTable(user)+' WHERE token_hash=?').bind(user.token_hash).run();
          return json({ok:true},200,{'set-cookie':cookie('',0)});
        }
        if(path==='/api/auth/password'&&request.method==='POST') {
          if(!user)return json({error:'Vui lòng đăng nhập.'},401);
          if(user.role==='demo')return json({error:'Tài khoản demo dùng chung không hỗ trợ đổi mật khẩu.'},403);
          if(quota)return json(quota,503,{'retry-after':String(quota.writeBlockedUntil-time)});
          const data=await bodyJSON(request);
          if(!validHex(data?.oldProof,64)||!validHex(data?.newProof,64)||!validHex(data?.newSalt,32))return json({error:'Mật khẩu mới không hợp lệ.'},400);
          const retry=await reserveAttempt(DB,'password:'+user.id,time,10,900,auth);if(retry>0)return json({error:'Đã thử quá nhiều lần. Vui lòng thử lại sau.'},429,{'retry-after':String(retry)});
          if(!await equalVerifier(await passwordVerifier(data.oldProof,user.verifier_salt),user.verifier))return json({error:'Mật khẩu hiện tại không đúng.'},401);
          const salt=randomHex(32),verifier=await passwordVerifier(data.newProof,salt);
          const result=await DB.prepare('UPDATE '+accountTable(user)+' SET client_salt=?,verifier_salt=?,verifier=?,password_version=password_version+1'+(user.auth_source==='teacher'?'':',must_change_password=0')+' WHERE id=? AND password_version=?').bind(data.newSalt,salt,verifier,user.id,user.password_version).run();
          if(!result.meta?.changes)return json({error:'Mật khẩu vừa thay đổi. Hãy đăng nhập lại.'},409);
          await DB.prepare('DELETE FROM '+sessionTable(user)+' WHERE user_id=?').bind(user.id).run();
          return json({ok:true},200,{'set-cookie':await newSession(DB,{...user,password_version:user.password_version+1},time,auth,quota)});
        }
        return json({error:'Không tìm thấy chức năng.'},404);
      }
      const user=await currentUser(request,DB,time,auth);
      if((path==='/login'||path==='/register')&&['GET','HEAD'].includes(request.method)) {
        if(path==='/login'&&user&&!user.must_change_password&&!url.searchParams.has('password'))return Response.redirect(url.origin+'/',302);
        return new Response(request.method==='HEAD'?null:authAssets['/login.html'].body,{headers:{...headers,'content-type':'text/html; charset=utf-8','content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"}});
      }
      if(!user||user.must_change_password) {
        if(path.startsWith('/api/'))return json({error:!user?'Vui lòng đăng nhập.':'Vui lòng đổi mật khẩu lần đầu.',code:!user?'login_required':'password_change_required'},!user?401:403);
        if(!user&&path==='/'&&['GET','HEAD'].includes(request.method)&&authAssets['/landing.html'])return assetResponse(authAssets['/landing.html'],request,path,{cache:'no-store',extra:{vary:'Cookie'}});
        if(!user&&!PRIVATE_APP_PATHS.has(path)&&path!=='/'&&['GET','HEAD'].includes(request.method)&&authAssets['/404.html'])return assetResponse(authAssets['/404.html'],request,path,{status:404,cache:'no-store'});
        return Response.redirect(url.origin+'/login',302);
      }
      const bookId=user.role==='demo'?demoStateId(user):realStateId(user),workspaceKey=await sha256(bookId);
      // Bind writes to the book originally loaded by this tab, even after another tab changes the cookie.
      if((path.startsWith('/api/state')&&!['GET','HEAD'].includes(request.method))||(path==='/api/demo/reset'&&request.method==='POST')) {
        if(request.headers.get('x-workspace-key')!==workspaceKey)return json({error:'Tài khoản hoặc phiên đăng nhập đã thay đổi. Hãy tải lại trang trước khi tiếp tục.',code:'workspace_changed'},409);
      }
      if(quota&&((path.startsWith('/api/state')&&!['GET','HEAD'].includes(request.method))||(path==='/api/demo/reset'&&request.method==='POST')))return json(quota,503,{'retry-after':String(quota.writeBlockedUntil-time)});
      if(quota&&user.role==='demo'&&path==='/api/state'&&request.method==='GET')return json({state:makeDemoState(),revision:0,updatedAt:null,storage:'preview',demoAccount:true,workspaceKey,account:{username:user.username},...quota},200);
      if(path==='/api/demo/reset') {
        if(request.method!=='POST')return json({error:'Phương thức không hợp lệ.'},405);
        if(request.headers.get('origin')!==url.origin)return json({error:'Yêu cầu không hợp lệ.'},403);
        if(user.role!=='demo')return json({error:'Chỉ tài khoản demo được khôi phục dữ liệu mẫu.'},403);
        const retry=await reserveAttempt(DB,'reset:'+user.token_hash,time,10,900,auth);
        if(retry>0)return json({error:'Bạn vừa khôi phục nhiều lần. Hãy thử lại sau.'},429,{'retry-after':String(retry)});
        const state=makeDemoState(),store=core.bookStore(DB),previous=await store.read(bookId);
        if(!previous.state)return json({error:'Phiên demo đã kết thúc. Vui lòng đăng nhập lại.'},401);
        const result=await store.replace(bookId,state,previous.revision);
        return json({...result,state,demoAccount:true,workspaceKey,expiresAt:user.expires_at});
      }
      const forwarded=new Headers(request.headers);
      forwarded.delete('oai-authenticated-user-id');forwarded.set('oai-authenticated-user-id',user.id);
      const target=core.forState(bookId);
      const response=await target.fetch(new Request(request,{headers:forwarded}),env,ctx);
      if(response.status===404&&!path.startsWith('/api/')&&['GET','HEAD'].includes(request.method)&&authAssets['/404.html'])return assetResponse(authAssets['/404.html'],request,path,{status:404,cache:'no-store'});
      if(path.startsWith('/api/state')&&response.ok) return json({...await response.json(),demoAccount:user.role==='demo',workspaceKey,account:{username:user.username},...(quota?{...quota,error:undefined}:{}),...(user.role==='demo'?{expiresAt:user.expires_at}:{})});
      const safeHeaders=new Headers(response.headers);safeHeaders.set('x-frame-options','DENY');
      return new Response(response.body,{status:response.status,statusText:response.statusText,headers:safeHeaders});
    }catch(error){const limit=databaseQuota(error,time);if(limit)return json(limit,503,{'retry-after':String(limit.writeBlockedUntil-time)});console.error(JSON.stringify({event:'standalone_request_failed',type:error?.name||'Error'}));return json({error:error.status?error.message:'Chưa xử lý được yêu cầu. Vui lòng thử lại.'},error.status||503);}
  }};
}
