import { emptyState, validateState } from '../public/model.js';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const securityHeaders = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'",
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...securityHeaders, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

async function readBody(request) {
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) {
    throw Object.assign(new Error('Dữ liệu quá lớn (tối đa 2 MB).'), { status: 413 });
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
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        throw Object.assign(new Error('Dữ liệu quá lớn (tối đa 2 MB).'), { status: 413 });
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

export function createWorker(assets, {stateId = 'classroom'} = {}) {
  return {
    forState(id) { return createWorker(assets, {stateId:id}); },
    async fetch(request, env) {
      const url = new URL(request.url);
      if (url.pathname === '/api/health') {
        if (request.method !== 'GET') return json({ ok: false }, 405);
        if (!env?.DB) return json({ ok: false }, 503);
        try {
          await env.DB.prepare('SELECT revision FROM app_state LIMIT 1').bind().first();
          return json({ ok: true, storage: 'ready' });
        } catch {
          return json({ ok: false }, 503);
        }
      }
      if (url.pathname === '/api/state') {
        if (!request.headers.get('oai-authenticated-user-id')) {
          return json({ error: 'Vui lòng đăng nhập để mở sổ lớp học.' }, 401);
        }
        if (!['GET', 'PUT'].includes(request.method)) {
          return json({ error: 'Phương thức không được hỗ trợ.' }, 405);
        }
        if (!env?.DB) {
          return json({ error: 'Chưa kết nối được cơ sở dữ liệu. Vui lòng thử lại sau.' }, 503);
        }
        if (request.method === 'PUT') {
          if (request.headers.get('origin') !== url.origin) {
            return json({ error: 'Yêu cầu lưu không hợp lệ. Hãy tải lại ứng dụng.' }, 403);
          }
          if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
            return json({ error: 'Dữ liệu cần được gửi dưới dạng JSON.' }, 415);
          }
        }
        try {
          if (request.method === 'GET') {
            const row = await env.DB.prepare('SELECT data, revision, updated_at FROM app_state WHERE id = ?').bind(stateId).first();
            return json({ state: row ? JSON.parse(row.data) : null, revision: row?.revision ?? 0, updatedAt: row?.updated_at ?? null });
          }
          const body = await readBody(request);
          if (!body || !Number.isSafeInteger(body.revision) || body.revision < 0 || body.revision >= Number.MAX_SAFE_INTEGER) {
            return json({ error: 'Phiên bản dữ liệu không hợp lệ.' }, 400);
          }
          try { validateState(body.state); }
          catch (error) { return json({ error: error.message || 'Dữ liệu lớp học không hợp lệ.' }, 400); }
          const serialized = JSON.stringify(body.state);
          const updatedAt = new Date().toISOString();
          const revision = body.revision + 1;
          let result;
          if (body.revision === 0) {
            result = await env.DB.prepare('INSERT OR IGNORE INTO app_state (id, data, revision, updated_at) VALUES (?, ?, ?, ?)').bind(stateId, serialized, revision, updatedAt).run();
          } else {
            result = await env.DB.prepare('UPDATE app_state SET data = ?, revision = ?, updated_at = ? WHERE id = ? AND revision = ?').bind(serialized, revision, updatedAt, stateId, body.revision).run();
          }
          if (!result.meta?.changes) {
            const current = await env.DB.prepare('SELECT revision, updated_at FROM app_state WHERE id = ?').bind(stateId).first();
            return json({ error: 'Dữ liệu vừa được thay đổi ở một cửa sổ khác. Hãy tải bản mới trước khi tiếp tục.', revision: current?.revision ?? 0, updatedAt: current?.updated_at ?? null }, 409);
          }
          return json({ state: body.state, revision, updatedAt });
        } catch (error) {
          if (error.status) return json({ error: error.message }, error.status);
          console.error('Classroom state request failed', error?.name || 'Error');
          return json({ error: 'Chưa lưu được lên máy chủ. Dữ liệu chưa được xác nhận; vui lòng thử lại.' }, 500);
        }
      }
      if (url.pathname.startsWith('/api/')) return json({ error: 'Không tìm thấy chức năng này.' }, 404);
      if (!['GET', 'HEAD'].includes(request.method)) return new Response('Method not allowed', { status: 405 });
      const path = url.pathname === '/' ? '/index.html' : url.pathname;
      const asset = assets[path];
      if (!asset) return new Response('Not found', { status: 404 });
      return new Response(request.method === 'HEAD' ? null : asset.body, {
        headers: { ...securityHeaders, 'content-type': asset.type, 'cache-control': 'no-cache' },
      });
    },
  };
}

export default createWorker({});
