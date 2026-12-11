import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import {
  b64uEncode,
  b64uDecode,
  generateVapidKeys,
  sendWebPush,
} from '../cloudflare/webpush.js';
import {
  vietnamNowParts,
  inspectTodayPending,
  buildReminderPayload,
  runDailyReminders,
  default as reminderWorker,
} from '../cloudflare/reminder-worker.js';
import { createPasswordApp, passwordProof, passwordVerifier } from '../cloudflare/auth.js';
import { createWorker } from '../worker/index.js';
import { createShowcaseState } from '../cloudflare/demo.js';
import { emptyState } from '../public/model.js';

const te = new TextEncoder();
const td = new TextDecoder();

function concatBytes(...parts) {
  const total = parts.reduce((n, p) => n + p.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) { out.set(p, offset); offset += p.byteLength; }
  return out;
}

async function hmacSha256(keyBytes, dataBytes) {
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, dataBytes));
}

async function makeSubscriber() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return {
    pair,
    pubRaw,
    auth,
    subscription: {
      endpoint: 'https://push.example.test/v1/sub/' + crypto.randomUUID(),
      p256dh: b64uEncode(pubRaw),
      auth: b64uEncode(auth),
    },
  };
}

// Independent RFC 8291 (aes128gcm) decryption to verify our sender encrypts spec-compliant ciphertext.
async function decryptAes128Gcm(bodyBytes, subscriber) {
  const salt = bodyBytes.slice(0, 16);
  const rs = new DataView(bodyBytes.buffer, bodyBytes.byteOffset, bodyBytes.byteLength).getUint32(16, false);
  assert.equal(rs, 4096);
  const idLen = bodyBytes[20];
  assert.equal(idLen, 65);
  const asPublicBytes = bodyBytes.slice(21, 21 + idLen);
  const ciphertext = bodyBytes.slice(21 + idLen);

  const asPublicKey = await crypto.subtle.importKey('raw', asPublicBytes, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asPublicKey }, subscriber.pair.privateKey, 256));
  const prkKey = await hmacSha256(subscriber.auth, ecdhSecret);
  const keyInfo = concatBytes(te.encode('WebPush: info\0'), subscriber.pubRaw, asPublicBytes, new Uint8Array([1]));
  const ikm = await hmacSha256(prkKey, keyInfo);

  const prk = await hmacSha256(salt, ikm);
  const cek = (await hmacSha256(prk, concatBytes(te.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmacSha256(prk, concatBytes(te.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const padded = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aesKey, ciphertext));
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end--;
  assert.equal(padded[end], 2, 'RFC 8188 final record delimiter must be 0x02');
  return td.decode(padded.slice(0, end));
}

function makeD1(db) {
  return {
    prepare(sql) {
      return {
        bind(...params) {
          return {
            sql,
            params,
            async first() { return db.prepare(sql).get(...params) || null; },
            async all() { return { results: db.prepare(sql).all(...params) }; },
            async run() { return { meta: { changes: db.prepare(sql).run(...params).changes } }; },
          };
        },
      };
    },
  };
}

test('RFC 8291 aes128gcm encryption and RFC 8292 VAPID ES256 JWT verify end-to-end', async () => {
  const vapidKeys = await generateVapidKeys();
  const vapid = { ...vapidKeys, subject: 'mailto:teacher@hofuda.test' };
  const subscriber = await makeSubscriber();
  const payload = {
    title: 'Hofuda · Nhắc ghi chép cuối ngày',
    body: 'Hôm nay còn 2 buổi dạy chưa hoàn tất điểm danh.',
    url: '/#calendar',
    tag: 'hofuda-daily-reminder',
  };

  let captured = null;
  const fixedNow = Date.parse('2026-11-19T14:30:00Z');
  const res = await sendWebPush(subscriber.subscription, payload, vapid, {
    now: () => fixedNow,
    fetchImpl: async (url, init) => {
      captured = { url, init };
      return new Response(null, { status: 201 });
    },
  });

  assert.deepEqual(res, { ok: true, status: 201, gone: false });
  assert.equal(captured.url, subscriber.subscription.endpoint);
  assert.equal(captured.init.method, 'POST');
  assert.equal(captured.init.headers['Content-Encoding'], 'aes128gcm');
  assert.equal(captured.init.headers['Content-Type'], 'application/octet-stream');

  // Verify VAPID Authorization header & ES256 JWT signature
  const authMatch = /^vapid t=([^,]+), k=([A-Za-z0-9_-]+)$/.exec(captured.init.headers.Authorization);
  assert.ok(authMatch, 'Authorization header follows RFC 8292 vapid scheme');
  assert.equal(authMatch[2], vapid.publicKey);
  const [hB64, cB64, sB64] = authMatch[1].split('.');
  const header = JSON.parse(td.decode(b64uDecode(hB64)));
  const claims = JSON.parse(td.decode(b64uDecode(cB64)));
  assert.deepEqual(header, { typ: 'JWT', alg: 'ES256' });
  assert.equal(claims.aud, 'https://push.example.test');
  assert.equal(claims.sub, 'mailto:teacher@hofuda.test');
  assert.equal(claims.exp, Math.floor(fixedNow / 1000) + 12 * 3600);

  const verifyKey = await crypto.subtle.importKey('raw', b64uDecode(vapid.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const validSig = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    verifyKey,
    b64uDecode(sB64),
    te.encode(`${hB64}.${cB64}`)
  );
  assert.equal(validSig, true, 'VAPID JWT ES256 signature must verify with VAPID public key');

  // Decrypt body independently and compare JSON payload
  const decrypted = await decryptAes128Gcm(new Uint8Array(captured.init.body), subscriber);
  assert.deepEqual(JSON.parse(decrypted), payload);

  // Reject insecure HTTP push endpoints
  await assert.rejects(
    () => sendWebPush({ ...subscriber.subscription, endpoint: 'http://insecure.test/push' }, payload, vapid),
    /HTTPS/
  );
});

test('Push API endpoints handle subscribe, settings, test push, 410 cleanup, unsubscribe, and demo restrictions', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8'));

  const ownerSalt = 'a1'.repeat(16), demoSalt = 'b2'.repeat(16), verifierSalt = 'c3'.repeat(32);
  const ownerProof = await passwordProof('OwnerPushTest#2026', ownerSalt);
  const demoProof = await passwordProof('LopCoYen@2026', demoSalt);
  const insert = db.prepare('INSERT INTO auth_users(id,username,email,role,client_salt,verifier_salt,verifier,must_change_password,created_at) VALUES(?,?,?,?,?,?,?,0,?)');
  insert.run('owner', 'truong', 'owner@example.test', 'owner', ownerSalt, verifierSalt, await passwordVerifier(ownerProof, verifierSalt), '2026-11-19');
  insert.run('demo', 'demo', 'demo@example.test', 'demo', demoSalt, verifierSalt, await passwordVerifier(demoProof, verifierSalt), '2026-11-19');

  const DB = makeD1(db);
  const vapid = await generateVapidKeys();
  const env = {
    DB,
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_PRIVATE_JWK: vapid.privateJwk,
    VAPID_SUBJECT: 'mailto:xuantruongyen@gmail.com',
  };
  let clock = Date.parse('2026-11-19T14:00:00Z');
  const app = createPasswordApp(createWorker({}), {}, { now: () => clock, makeDemoState: () => createShowcaseState('2026-11-19') });
  const send = (path, method = 'GET', data, cookie = '', headers = {}) =>
    app.fetch(new Request('https://hofuda.test' + path, {
      method,
      headers: { origin: 'https://hofuda.test', 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.10', cookie, ...headers },
      ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
    }), env);

  const login = async (email, proof) => {
    const res = await send('/api/auth/login', 'POST', { email, proof });
    assert.equal(res.status, 200);
    return res.headers.get('set-cookie').split(';')[0];
  };

  const ownerCookie = await login('owner@example.test', ownerProof);
  const demoCookie = await login('demo', demoProof);
  const sub1 = await makeSubscriber();

  // Demo cannot subscribe
  const demoStatus = await (await send('/api/push/status', 'GET', undefined, demoCookie)).json();
  assert.equal(demoStatus.demoAccount, true);
  assert.equal(demoStatus.supported, true);
  assert.equal((await send('/api/push/subscribe', 'POST', {
    endpoint: sub1.subscription.endpoint,
    keys: { p256dh: sub1.subscription.p256dh, auth: sub1.subscription.auth },
  }, demoCookie)).status, 403);

  // Cross-origin rejected
  assert.equal((await send('/api/push/subscribe', 'POST', {
    endpoint: sub1.subscription.endpoint,
    keys: { p256dh: sub1.subscription.p256dh, auth: sub1.subscription.auth },
  }, ownerCookie, { origin: 'https://evil.test' })).status, 403);

  // Invalid keys rejected
  assert.equal((await send('/api/push/subscribe', 'POST', {
    endpoint: 'https://push.example.test/x',
    keys: { p256dh: 'short', auth: 'short' },
  }, ownerCookie)).status, 400);

  // Subscribe succeeds
  const subRes = await send('/api/push/subscribe', 'POST', {
    endpoint: sub1.subscription.endpoint,
    keys: { p256dh: sub1.subscription.p256dh, auth: sub1.subscription.auth },
    remindTime: '21:30',
    onlyWhenPending: true,
  }, ownerCookie);
  assert.equal(subRes.status, 200);

  const st = await (await send('/api/push/status?endpoint=' + encodeURIComponent(sub1.subscription.endpoint), 'GET', undefined, ownerCookie)).json();
  assert.equal(st.enabled, true);
  assert.equal(st.deviceSubscribed, true);
  assert.equal(st.deviceCount, 1);
  assert.equal(st.remindTime, '21:30');
  assert.equal(st.onlyWhenPending, true);

  // Update settings
  const upd = await send('/api/push/settings', 'POST', { remindTime: '20:30', onlyWhenPending: false }, ownerCookie);
  assert.equal(upd.status, 200);
  const st2 = await (await send('/api/push/status?endpoint=' + encodeURIComponent(sub1.subscription.endpoint), 'GET', undefined, ownerCookie)).json();
  assert.equal(st2.remindTime, '20:30');
  assert.equal(st2.onlyWhenPending, false);

  // Test push (mock global fetch)
  const realFetch = globalThis.fetch;
  let mockStatus = 201;
  let pushedBody = null;
  globalThis.fetch = async (_url, init) => {
    pushedBody = new Uint8Array(init.body);
    return new Response(null, { status: mockStatus });
  };
  t.after(() => { globalThis.fetch = realFetch; });

  const testOk = await send('/api/push/test', 'POST', { endpoint: sub1.subscription.endpoint }, ownerCookie);
  assert.equal(testOk.status, 200);
  const decrypted = JSON.parse(await decryptAes128Gcm(pushedBody, sub1));
  assert.match(decrypted.body, /20:30/);

  // 410 Gone automatically deletes subscription
  mockStatus = 410;
  const testGone = await send('/api/push/test', 'POST', { endpoint: sub1.subscription.endpoint }, ownerCookie);
  assert.equal(testGone.status, 410);
  assert.equal(db.prepare('SELECT count(*) n FROM push_subscriptions').get().n, 0);

  // Max 5 devices per user enforced
  for (let i = 0; i < 5; i++) {
    const s = await makeSubscriber();
    const r = await send('/api/push/subscribe', 'POST', {
      endpoint: s.subscription.endpoint,
      keys: { p256dh: s.subscription.p256dh, auth: s.subscription.auth },
    }, ownerCookie);
    assert.equal(r.status, 200);
  }
  const sixth = await makeSubscriber();
  const r6 = await send('/api/push/subscribe', 'POST', {
    endpoint: sixth.subscription.endpoint,
    keys: { p256dh: sixth.subscription.p256dh, auth: sixth.subscription.auth },
  }, ownerCookie);
  assert.equal(r6.status, 400);

  // Unsubscribe all
  const unsub = await send('/api/push/unsubscribe', 'POST', {}, ownerCookie);
  assert.equal(unsub.status, 200);
  assert.equal(db.prepare('SELECT count(*) n FROM push_subscriptions').get().n, 0);
});

test('Cron worker converts Vietnam time, respects only_when_pending, prevents duplicate daily sends, and prunes 410 endpoints', async t => {
  const p2130 = vietnamNowParts(Date.parse('2026-11-19T14:30:00Z'));
  assert.equal(p2130.date, '2026-11-19');
  assert.equal(p2130.timeSlot, '21:30');
  assert.equal(p2130.slot15, 30);
  const p0005 = vietnamNowParts(Date.parse('2026-11-19T17:05:00Z'));
  assert.equal(p0005.date, '2026-11-20');
  assert.equal(p0005.timeSlot, '00:00');
  assert.equal(p0005.slot15, 0);
  assert.equal(reminderWorker.fetch().status, 404);

  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8'));
  const DB = makeD1(db);
  const vapid = await generateVapidKeys();
  const env = {
    DB,
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_PRIVATE_JWK: vapid.privateJwk,
    VAPID_SUBJECT: 'mailto:xuantruongyen@gmail.com',
  };

  // Book 1 (relational): 1 pending session today
  db.prepare('INSERT INTO classroom_books(id,revision,updated_at,root_json,ready) VALUES(?,1,?,?,1)').run('teacher:t1', '2026-11-19T00:00:00Z', '{}');
  db.prepare('INSERT INTO lesson_sessions(book_id,id,position,data) VALUES(?,?,0,?)').run(
    'teacher:t1', 's1', JSON.stringify({ id: 's1', classId: 'c1', kind: 'regular', originalDate: '2026-11-19', date: '2026-11-19', start: '18:00', end: '19:30', status: 'scheduled' })
  );

  // Book 2 (relational): all completed today
  db.prepare('INSERT INTO classroom_books(id,revision,updated_at,root_json,ready) VALUES(?,1,?,?,1)').run('teacher:t2', '2026-11-19T00:00:00Z', '{}');
  db.prepare('INSERT INTO lesson_sessions(book_id,id,position,data) VALUES(?,?,0,?)').run(
    'teacher:t2', 's2', JSON.stringify({ id: 's2', classId: 'c2', kind: 'regular', originalDate: '2026-11-19', date: '2026-11-19', start: '18:00', end: '19:30', status: 'completed' })
  );

  // Book 3 (legacy app_state): 0 sessions today, but only_when_pending = 0
  const s3 = emptyState();
  db.prepare('INSERT INTO app_state(id,data,revision,updated_at) VALUES(?,?,1,?)').run('teacher:t3', JSON.stringify(s3), '2026-11-19T00:00:00Z');

  // Book 4 (legacy app_state): 1 pending session today, but endpoint returns 410
  const s4 = emptyState();
  s4.sessions.push({ id: 's4', date: '2026-11-19', status: 'scheduled' });
  db.prepare('INSERT INTO app_state(id,data,revision,updated_at) VALUES(?,?,1,?)').run('teacher:t4', JSON.stringify(s4), '2026-11-19T00:00:00Z');

  assert.deepEqual(await inspectTodayPending(DB, 'teacher:t1', '2026-11-19'), { totalToday: 1, pendingToday: 1 });
  assert.deepEqual(await inspectTodayPending(DB, 'teacher:t2', '2026-11-19'), { totalToday: 1, pendingToday: 0 });
  assert.deepEqual(await inspectTodayPending(DB, 'teacher:t4', '2026-11-19'), { totalToday: 1, pendingToday: 1 });

  const [sub1, sub2, sub3, sub4] = await Promise.all([makeSubscriber(), makeSubscriber(), makeSubscriber(), makeSubscriber()]);
  const addSub = db.prepare('INSERT INTO push_subscriptions(id,user_id,auth_source,book_id,endpoint,p256dh,auth,enabled,remind_time,only_when_pending,created_at,updated_at) VALUES(?,?,?,?,?,?,?,1,?,?,?,?)');
  addSub.run('p1', 't1', 'teacher', 'teacher:t1', sub1.subscription.endpoint, sub1.subscription.p256dh, sub1.subscription.auth, '21:30', 1, '2026-11-19', '2026-11-19');
  addSub.run('p2', 't2', 'teacher', 'teacher:t2', sub2.subscription.endpoint, sub2.subscription.p256dh, sub2.subscription.auth, '21:30', 1, '2026-11-19', '2026-11-19');
  addSub.run('p3', 't3', 'teacher', 'teacher:t3', sub3.subscription.endpoint, sub3.subscription.p256dh, sub3.subscription.auth, '21:30', 0, '2026-11-19', '2026-11-19');
  addSub.run('p4', 't4', 'teacher', 'teacher:t4', sub4.subscription.endpoint, sub4.subscription.p256dh, sub4.subscription.auth, '21:30', 1, '2026-11-19', '2026-11-19');

  const sentTo = [];
  const runAt2130 = () => runDailyReminders(env, {
    now: () => Date.parse('2026-11-19T14:30:00Z'),
    fetchImpl: async (url) => {
      sentTo.push(url);
      if (url === sub4.subscription.endpoint) return new Response(null, { status: 410 });
      return new Response(null, { status: 201 });
    },
  });

  const firstRun = await runAt2130();
  assert.equal(firstRun.date, '2026-11-19');
  assert.equal(firstRun.timeSlot, '21:30');
  assert.equal(firstRun.checked, 4);
  assert.equal(firstRun.sent, 2);
  assert.equal(firstRun.skippedPending, 1);
  assert.equal(firstRun.removed, 1);
  assert.ok(sentTo.includes(sub1.subscription.endpoint));
  assert.ok(!sentTo.includes(sub2.subscription.endpoint));
  assert.ok(sentTo.includes(sub3.subscription.endpoint));
  assert.equal(db.prepare('SELECT id FROM push_subscriptions WHERE id = ?').get('p4'), undefined, '410 subscription is deleted');

  // Re-running on the same day does NOT duplicate pushes to p1/p3
  const secondRun = await runAt2130();
  assert.equal(secondRun.sent, 0);
  assert.equal(secondRun.skippedPending, 1);

  // Build payload messages check
  assert.match(buildReminderPayload({ pendingToday: 2, totalToday: 2, remindTime: '21:30' }).body, /2 buổi dạy chưa hoàn tất/);
  assert.match(buildReminderPayload({ pendingToday: 0, totalToday: 3, remindTime: '21:30' }).body, /hoàn tất 3 buổi dạy/);
  assert.match(buildReminderPayload({ pendingToday: 0, totalToday: 0, remindTime: '21:30' }).body, /21:30/);
});

test('005-push-reminders.sql and 007-smart-reminders.sql migrations apply cleanly', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const sql5 = readFileSync(new URL('../cloudflare/migrations/005-push-reminders.sql', import.meta.url), 'utf8');
    const sql7 = readFileSync(new URL('../cloudflare/migrations/007-smart-reminders.sql', import.meta.url), 'utf8');
    db.exec(sql5);
    db.exec(sql5);
    db.exec(sql7);
    const cols = db.prepare('PRAGMA table_info(push_subscriptions)').all().map(c => c.name);
    for (const col of ['id', 'user_id', 'auth_source', 'book_id', 'endpoint', 'p256dh', 'auth', 'enabled', 'daily_reminder', 'remind_time', 'only_when_pending', 'class_reminder', 'class_lead_minutes', 'tuition_reminder', 'tuition_day', 'last_sent_date', 'last_class_sent_key', 'last_tuition_sent_month']) {
      assert.ok(cols.includes(col), 'missing column ' + col);
    }
  } finally {
    db.close();
  }
});

test('Cron worker sends pre-class reminders and monthly tuition reminders without duplicates', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8'));
  const DB = makeD1(db);
  const vapid = await generateVapidKeys();
  const env = {
    DB,
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_PRIVATE_JWK: vapid.privateJwk,
    VAPID_SUBJECT: 'mailto:xuantruongyen@gmail.com',
  };

  // Book with a class at 17:30 on 2026-11-28 and unpaid + unbilled tuition for 2026-11
  const state = emptyState();
  state.classes.push({ id: 'c1', name: 'Toán K1', days: [6], start: '17:30', end: '19:00', rate: 100000 });
  state.sessions.push({
    id: 's-1730', classId: 'c1', date: '2026-11-28', start: '17:30', end: '19:00', status: 'scheduled',
    attendance: { st2: { status: 'present', rate: 100000 } },
  });
  state.invoices.push({
    id: 'inv1', studentId: 'st1', month: '2026-11', total: 400000, payments: [{ id: 'pay1', amount: 100000 }], notifiedAt: null,
  });
  db.prepare('INSERT INTO app_state(id,data,revision,updated_at) VALUES(?,?,1,?)').run('teacher:smart1', JSON.stringify(state), '2026-11-28T00:00:00Z');

  const sub = await makeSubscriber();
  db.prepare('INSERT INTO push_subscriptions(id,user_id,auth_source,book_id,endpoint,p256dh,auth,enabled,daily_reminder,remind_time,only_when_pending,class_reminder,class_lead_minutes,tuition_reminder,tuition_day,created_at,updated_at) VALUES(?,?,?,?,?,?,?,1,1,?,1,1,30,1,28,?,?)')
    .run('ps1', 'smart1', 'teacher', 'teacher:smart1', sub.subscription.endpoint, sub.subscription.p256dh, sub.subscription.auth, '21:30', '2026-11-28', '2026-11-28');

  const pushed = [];
  const captureFetch = async (_url, init) => {
    const plain = JSON.parse(await decryptAes128Gcm(new Uint8Array(init.body), sub));
    pushed.push(plain);
    return new Response(null, { status: 201 });
  };

  // 09:00 VN on 28th (02:00 UTC) -> sends monthly tuition reminder
  const tuitionRun1 = await runDailyReminders(env, { now: () => Date.parse('2026-11-28T02:00:00Z'), fetchImpl: captureFetch });
  assert.equal(tuitionRun1.tuitionSent, 1);
  assert.equal(pushed.length, 1);
  assert.match(pushed[0].title, /Nhắc học phí tháng 11\/2026/);
  assert.match(pushed[0].body, /1 học sinh chưa đóng đủ/);
  assert.match(pushed[0].body, /1 học sinh chưa lập phiếu/);
  assert.equal(pushed[0].url, '/#tuition');

  // Re-running at 09:00 VN does NOT duplicate tuition reminder
  const tuitionRun2 = await runDailyReminders(env, { now: () => Date.parse('2026-11-28T02:00:00Z'), fetchImpl: captureFetch });
  assert.equal(tuitionRun2.tuitionSent, 0);

  // 17:00 VN (10:00 UTC) -> 30 minutes before 17:30 class -> sends pre-class reminder
  const classRun1 = await runDailyReminders(env, { now: () => Date.parse('2026-11-28T10:00:00Z'), fetchImpl: captureFetch });
  assert.equal(classRun1.classSent, 1);
  assert.equal(pushed.length, 2);
  assert.match(pushed[1].title, /Sắp đến giờ dạy/);
  assert.match(pushed[1].body, /Toán K1/);
  assert.match(pushed[1].body, /17:30–19:00/);
  assert.equal(pushed[1].url, '/#calendar');

  // 17:15 VN (10:15 UTC) -> same class already reminded -> does NOT duplicate
  const classRun2 = await runDailyReminders(env, { now: () => Date.parse('2026-11-28T10:15:00Z'), fetchImpl: captureFetch });
  assert.equal(classRun2.classSent, 0);
});
