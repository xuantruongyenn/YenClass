import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import {
  createPasswordApp,
  passwordProof,
  passwordVerifier,
  generateRecoveryKey,
  normalizeRecoveryKey,
} from '../cloudflare/auth.js';
import { createWorker } from '../worker/index.js';
import { createShowcaseState } from '../cloudflare/demo.js';
import { emptyState } from '../public/model.js';

const ownerSalt = 'a1'.repeat(16);
const teacherSalt = 'b2'.repeat(16);
const newSalt = 'c3'.repeat(16);
const demoSalt = 'd4'.repeat(16);
const verifierSalt = 'e5'.repeat(32);

const ownerProof = await passwordProof('OwnerSecurePassword#2026', ownerSalt);
const teacherProof = await passwordProof('TeacherInitialPass#2026', teacherSalt);
const recoveredProof = await passwordProof('TeacherRecoveredPass#2027', newSalt);
const demoProof = await passwordProof('LopCoYen@2026', demoSalt);
const ownerVerifier = await passwordVerifier(ownerProof, verifierSalt);
const demoVerifier = await passwordVerifier(demoProof, verifierSalt);

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=ON');
  db.exec(readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8'));
  const ins = db.prepare('INSERT INTO auth_users(id,username,email,role,client_salt,verifier_salt,verifier,must_change_password,created_at) VALUES(?,?,?,?,?,?,?,0,?)');
  ins.run('owner', 'truong', 'owner@example.test', 'owner', ownerSalt, verifierSalt, ownerVerifier, '2026-11-19');
  ins.run('demo', 'demo', 'demo@example.test', 'demo', demoSalt, verifierSalt, demoVerifier, '2026-11-19');
  db.prepare('INSERT INTO app_state VALUES(?,?,1,?)').run('classroom', JSON.stringify(emptyState()), '2026-11-19T00:00:00Z');

  const DB = {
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
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const res = statements.map(stmt => ({ meta: { changes: db.prepare(stmt.sql).run(...stmt.params).changes } }));
        db.exec('COMMIT');
        return res;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
  };

  let clock = Date.parse('2026-11-19T08:00:00Z');
  const app = createPasswordApp(
    createWorker({}),
    { '/login.html': { type: 'text/html; charset=utf-8', body: '<h1>Hofuda Auth</h1>' } },
    { now: () => clock, makeDemoState: () => createShowcaseState('2026-11-19') }
  );

  const send = (path, method = 'GET', data, cookie = '', headers = {}) =>
    app.fetch(new Request('https://hofuda.test' + path, {
      method,
      headers: {
        origin: 'https://hofuda.test',
        'content-type': 'application/json',
        'cf-connecting-ip': '198.51.100.42',
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
    }), { DB });

  return { db, send, advance: ms => { clock += ms; } };
}

test('recovery key format excludes ambiguous characters and normalizes flexibly', () => {
  for (let i = 0; i < 30; i++) {
    const key = generateRecoveryKey();
    assert.match(key, /^HFDA-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}(?:-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}){3}$/);
    assert.doesNotMatch(key.slice(5), /[01IO]/);
    assert.equal(normalizeRecoveryKey(key), key.replace(/-/g, ''));
    assert.equal(normalizeRecoveryKey(key.toLowerCase().replace(/-/g, ' ')), key.replace(/-/g, ''));
    assert.equal(normalizeRecoveryKey(key.slice(5).toLowerCase()), key.replace(/-/g, ''));
  }
  assert.equal(normalizeRecoveryKey('bad-key'), null);
  assert.equal(normalizeRecoveryKey('HFDA-0000-1111-IIII-OOOO'), null);
});

test('teacher signup with email issues hashed one-time recovery key and supports email login + password recovery with key rotation', async t => {
  const f = fixture(t);

  // /forgot page renders cleanly
  assert.equal((await f.send('/forgot')).status, 200);

  // Invalid email and duplicate owner email rejected
  assert.equal((await f.send('/api/auth/register', 'POST', {
    username: 'co.lan', displayName: 'Cô Lan', email: 'not-an-email', salt: teacherSalt, proof: teacherProof,
  })).status, 400);
  assert.equal((await f.send('/api/auth/register', 'POST', {
    username: 'co.lan', displayName: 'Cô Lan', email: 'OWNER@EXAMPLE.TEST', salt: teacherSalt, proof: teacherProof,
  })).status, 409);

  // Valid signup with email
  const regRes = await f.send('/api/auth/register', 'POST', {
    username: 'co.lan', displayName: 'Cô Lan', email: ' CoLan@Gmail.com ', salt: teacherSalt, proof: teacherProof,
  });
  assert.equal(regRes.status, 201);
  const regBody = await regRes.json();
  assert.match(regBody.recoveryKey, /^HFDA-/);
  assert.equal(regBody.email, 'colan@gmail.com');
  const firstCookie = regRes.headers.get('set-cookie').split(';')[0];

  // Raw recovery key is NEVER stored in DB
  const recRow = f.db.prepare('SELECT * FROM account_recovery').get();
  assert.equal(recRow.email, 'colan@gmail.com');
  assert.ok(!recRow.recovery_verifier.includes(regBody.recoveryKey.replace(/-/g, '')));

  // Login works using email (case-insensitive) via options + login
  const optRes = await f.send('/api/auth/options?username=COLAN@GMAIL.COM');
  assert.equal((await optRes.json()).salt, teacherSalt);
  const emailLogin = await f.send('/api/auth/login', 'POST', { username: 'COLAN@GMAIL.COM', proof: teacherProof });
  assert.equal(emailLogin.status, 200);
  const secondCookie = emailLogin.headers.get('set-cookie').split(';')[0];

  // Account info reflects email and active recovery key
  const acct = await (await f.send('/api/auth/account', 'GET', undefined, firstCookie)).json();
  assert.equal(acct.username, 'co.lan');
  assert.equal(acct.email, 'colan@gmail.com');
  assert.equal(acct.hasRecoveryKey, true);

  // Wrong recovery key fails
  const badRecover = await f.send('/api/auth/recover', 'POST', {
    username: 'colan@gmail.com', recoveryKey: 'HFDA-2222-3333-4444-5555', newSalt, newProof: recoveredProof,
  });
  assert.equal(badRecover.status, 401);

  // Valid recovery via email with lowercase/no-hyphen key rotates key, updates password, and revokes old sessions
  const okRecover = await f.send('/api/auth/recover', 'POST', {
    username: 'colan@gmail.com',
    recoveryKey: regBody.recoveryKey.toLowerCase().replace(/-/g, ' '),
    newSalt,
    newProof: recoveredProof,
  });
  assert.equal(okRecover.status, 200);
  const recData = await okRecover.json();
  assert.equal(recData.username, 'co.lan');
  assert.match(recData.recoveryKey, /^HFDA-/);
  assert.notEqual(recData.recoveryKey, regBody.recoveryKey);
  const recoveredCookie = okRecover.headers.get('set-cookie').split(';')[0];

  // Old sessions are invalidated; new session works
  assert.equal((await f.send('/api/auth/account', 'GET', undefined, firstCookie)).status, 401);
  assert.equal((await f.send('/api/auth/account', 'GET', undefined, secondCookie)).status, 401);
  assert.equal((await f.send('/api/auth/account', 'GET', undefined, recoveredCookie)).status, 200);

  // Old password no longer works; new password works
  assert.equal((await f.send('/api/auth/login', 'POST', { username: 'co.lan', proof: teacherProof })).status, 401);
  assert.equal((await f.send('/api/auth/login', 'POST', { username: 'co.lan', proof: recoveredProof })).status, 200);

  // Old recovery key cannot be reused (one-time use)
  assert.equal((await f.send('/api/auth/recover', 'POST', {
    username: 'co.lan', recoveryKey: regBody.recoveryKey, newSalt: teacherSalt, newProof: teacherProof,
  })).status, 401);
});

test('legacy owner can generate recovery key, recover password, and teacher can update email; demo is blocked and recovery is rate-limited', async t => {
  const f = fixture(t);

  // Owner logs in, sees hasRecoveryKey: false initially
  const ownerLogin = await f.send('/api/auth/login', 'POST', { username: 'truong', proof: ownerProof });
  const ownerCookie = ownerLogin.headers.get('set-cookie').split(';')[0];
  const initialAcct = await (await f.send('/api/auth/account', 'GET', undefined, ownerCookie)).json();
  assert.equal(initialAcct.hasRecoveryKey, false);
  assert.equal(initialAcct.email, 'owner@example.test');

  // Wrong current password rejected for regenerate
  assert.equal((await f.send('/api/auth/recovery/regenerate', 'POST', { currentProof: teacherProof }, ownerCookie)).status, 401);

  // Owner generates recovery key
  const regen = await f.send('/api/auth/recovery/regenerate', 'POST', { currentProof: ownerProof }, ownerCookie);
  assert.equal(regen.status, 200);
  const { recoveryKey: ownerKey } = await regen.json();
  assert.match(ownerKey, /^HFDA-/);

  // Owner recovers password using generated recovery key
  const recOwner = await f.send('/api/auth/recover', 'POST', {
    username: 'truong', recoveryKey: ownerKey, newSalt, newProof: recoveredProof,
  });
  assert.equal(recOwner.status, 200);
  assert.equal((await f.send('/api/auth/login', 'POST', { username: 'truong', proof: recoveredProof })).status, 200);

  // Teacher updates email and logs in with new email
  const reg = await f.send('/api/auth/register', 'POST', {
    username: 'co.hoa', displayName: 'Cô Hoa', salt: teacherSalt, proof: teacherProof,
  });
  const hoaCookie = reg.headers.get('set-cookie').split(';')[0];
  const updEmail = await f.send('/api/auth/email', 'POST', { email: 'cohoa@edu.vn', currentProof: teacherProof }, hoaCookie);
  assert.equal(updEmail.status, 200);
  assert.equal((await f.send('/api/auth/login', 'POST', { username: 'cohoa@edu.vn', proof: teacherProof })).status, 200);

  // Demo account is blocked from recovery/email changes
  const demoLogin = await f.send('/api/auth/login', 'POST', { username: 'demo', proof: demoProof });
  const demoCookie = demoLogin.headers.get('set-cookie').split(';')[0];
  assert.equal((await f.send('/api/auth/recovery/regenerate', 'POST', { currentProof: demoProof }, demoCookie)).status, 403);
  assert.equal((await f.send('/api/auth/email', 'POST', { email: 'demo2@test.vn', currentProof: demoProof }, demoCookie)).status, 403);

  // Rate limit blocks after 5 recovery attempts from same IP
  for (let i = 0; i < 5; i++) {
    const r = await f.send('/api/auth/recover', 'POST', {
      username: 'co.hoa', recoveryKey: 'HFDA-2222-3333-4444-5555', newSalt, newProof: recoveredProof,
    }, '', { 'cf-connecting-ip': '203.0.113.99' });
    assert.equal(r.status, 401);
  }
  const limited = await f.send('/api/auth/recover', 'POST', {
    username: 'co.hoa', recoveryKey: 'HFDA-2222-3333-4444-5555', newSalt, newProof: recoveredProof,
  }, '', { 'cf-connecting-ip': '203.0.113.99' });
  assert.equal(limited.status, 429);
});

test('006-account-recovery.sql migration applies cleanly and idempotently', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const sql = readFileSync(new URL('../cloudflare/migrations/006-account-recovery.sql', import.meta.url), 'utf8');
    db.exec(sql);
    db.exec(sql);
    const cols = db.prepare('PRAGMA table_info(account_recovery)').all().map(c => c.name);
    for (const col of ['user_id', 'auth_source', 'email', 'recovery_salt', 'recovery_verifier', 'created_at', 'updated_at']) {
      assert.ok(cols.includes(col), 'missing column ' + col);
    }
  } finally {
    db.close();
  }
});
