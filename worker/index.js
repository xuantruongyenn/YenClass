import {databaseQuota} from './quota.js';
import { emptyState, validateState } from '../public/model.js';
import {createBookStore} from './relational.js';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const securityHeaders = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'",
};

function json(body, status = 200,extra={}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...securityHeaders, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',...extra },
  });
}

async function readBody(request,limit=MAX_BODY_BYTES) {
  if (Number(request.headers.get('content-length')) > limit) {
    throw Object.assign(new Error('Phần dữ liệu gửi lên quá lớn. Hãy tải lại trang để dùng cách lưu mới.'), { status: 413 });
  }
  const reader = request.body?.getReader();
  if (!reader) throw Object.assign(new Error('Thiếu dữ liệu cần lưu.'), { status: 400 });
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw Object.assign(new Error('Phần dữ liệu gửi lên quá lớn. Hãy tải lại trang để dùng cách lưu mới.'), { status: 413 });
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text);
  } catch (error) {
    if (error.status) throw error;
    throw Object.assign(new Error('Dữ liệu gửi lên không phải JSON hợp lệ.'), { status: 400 });
  } finally {
    reader.releaseLock();
  }
}

export function createWorker(assets, {stateId = 'classroom',storage='legacy'} = {}) {
  return {
    forState(id) { return createWorker(assets, {stateId:id,storage}); },
    bookStore(DB) { return createBookStore(DB,storage); },
    async fetch(request, env) {
      const url = new URL(request.url);
      if (url.pathname === '/api/health') {
        if (request.method !== 'GET') return json({ ok: false }, 405);
        if (!env?.DB) return json({ ok: false }, 503);
        try {
          await env.DB.prepare('SELECT revision FROM app_state LIMIT 1').bind().first();
          if(storage==='auto')await env.DB.prepare('SELECT revision FROM classroom_books LIMIT 1').bind().first();
          return json({ ok: true, storage: 'ready' });
        } catch {
          return json({ ok: false }, 503);
        }
      }
      if (url.pathname==='/api/state'||url.pathname.startsWith('/api/state/')) {
        if(!request.headers.get('oai-authenticated-user-id'))return json({error:'Vui lòng đăng nhập để mở sổ lớp học.'},401);
        if(!env?.DB)return json({error:'Chưa kết nối được cơ sở dữ liệu.'},503);
        const path=url.pathname,method=request.method;
        if(!['GET','PUT','PATCH','POST','DELETE'].includes(method))return json({error:'Phương thức không được hỗ trợ.'},405);
        if(method!=='GET'){
          if(request.headers.get('origin')!==url.origin)return json({error:'Yêu cầu lưu không hợp lệ. Hãy tải lại ứng dụng.'},403);
          if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))return json({error:'Dữ liệu cần được gửi dưới dạng JSON.'},415);
        }
        const store=createBookStore(env.DB,storage);
        try{
          if(path==='/api/state'&&method==='GET'){
            if(url.searchParams.get('paged')==='1')return json(await store.manifest(stateId));
            const data=await store.read(stateId);
            if(data.storage==='relational'&&new TextEncoder().encode(JSON.stringify(data.state)).byteLength>1800000)return json({error:'Sổ lớp đã lớn. Hãy tải lại trang để đọc dữ liệu theo từng phần.',code:'client_upgrade_required'},426);
            return json({state:data.state,revision:data.revision,updatedAt:data.updatedAt,...(data.storage==='relational'?{storage:data.storage}:{})});
          }
          if(path==='/api/state/parts'&&method==='GET')return json(await store.page(stateId,Number(url.searchParams.get('revision')),Number(url.searchParams.get('offset'))));
          if(path==='/api/state'&&['PUT','PATCH'].includes(method)){
            const body=await readBody(request,method==='PUT'?MAX_BODY_BYTES:1024*1024);
            if(!Number.isSafeInteger(body?.revision)||body.revision<0||body.revision>=Number.MAX_SAFE_INTEGER)return json({error:'Phiên bản dữ liệu không hợp lệ.'},400);
            if(method==='PUT'){try{validateState(body.state);}catch(error){return json({error:error.message},400);}const result=await store.replace(stateId,body.state,body.revision);return json({...result,...(result.storage==='legacy'?{state:body.state}:{})});}
            return json(await store.commit(stateId,body.revision,body.root,body.changes));
          }
          if(path==='/api/state/uploads'&&method==='POST')return json(await store.beginUpload(stateId,await readBody(request,1024*1024)),201);
          const match=path.match(/^\/api\/state\/uploads\/([a-f0-9-]{36})(?:\/(commit|parts\/(\d+)))?$/);
          if(match){const id=match[1];if(method==='DELETE'&&!match[2])return json(await store.cancelUpload(stateId,id));if(method==='PUT'&&match[3]!=null)return json(await store.uploadPart(stateId,id,Number(match[3]),await readBody(request,1024*1024)));if(method==='POST'&&match[2]==='commit')return json(await store.finishUpload(stateId,id));}
          return json({error:'Không tìm thấy chức năng lưu dữ liệu.'},405);
        }catch(error){
          const limit=databaseQuota(error);if(limit)return json(limit,503,{'retry-after':String(limit.writeBlockedUntil-Math.floor(Date.now()/1000))});
          if(error.status)return json({error:error.message,...(error.code?{code:error.code}:{})},error.status);
          if(/book_migrated_refresh_required/.test(error.message||''))return json({error:'Ứng dụng vừa cập nhật cách lưu. Hãy tải lại trang trước khi lưu tiếp.',code:'client_upgrade_required'},409);
          if(/constraint|SQLITE_CONSTRAINT/i.test(error.message||''))return json({error:'Dữ liệu có liên kết không hợp lệ hoặc bị trùng. Chưa lưu thay đổi.'},400);
          console.error(JSON.stringify({event:'book_storage_failed',type:error.name||'Error'}));return json({error:'Chưa lưu được lên máy chủ. Hãy tải lại trang và thử lại.'},503);
        }
      }
      if (url.pathname.startsWith('/api/')) return json({ error: 'Không tìm thấy chức năng này.' }, 404);
      if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405 });
      const path = url.pathname === '/' ? '/index.html' : url.pathname;
      const asset = assets[path];
      if (!asset) return new Response('Not found', { status: 404 });
      const body = request.method === 'HEAD' ? null : asset.encoding === 'base64' ? Uint8Array.from(atob(asset.body), c => c.charCodeAt(0)) : asset.body;
      const cacheControl = path === '/index.html' ? 'no-store' : path !== '/sw.js' && url.searchParams.has('v') ? 'private, max-age=31536000, immutable' : 'no-cache';
      return new Response(body, {
        headers: { ...securityHeaders, 'content-type': asset.type, 'cache-control': cacheControl, ...(path === '/sw.js' ? { 'service-worker-allowed': '/' } : {}) },
      });
    },
  };
}

export default createWorker({});
