import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {
  createPasswordApp,
  passwordProof,
  passwordVerifier,
  SECRET_QUESTIONS,
  normalizeSecretAnswer,
  normalizeSecretAnswers,
} from '../cloudflare/auth.js';
import { createWorker } from '../worker/index.js';
import { createShowcaseState } from '../cloudflare/demo.js';
import { emptyState } from '../public/model.js';

const ownerSalt = 'a1'.repeat(16);
const teacherSalt = 'b2'.repeat(16);
const newSalt = 'c3'.repeat(16);
const demoSalt = 'd4'.repeat(16);
const verifierSalt = 'e5'.repeat(32);

const ownerProof = await passwordProof('OwnerPass8!', ownerSalt);
const teacherProof = await passwordProof('Teacher8!', teacherSalt);
const recoveredProof = await passwordProof('NewPass99', newSalt);
const demoProof = await passwordProof('LopCoYen@2026', demoSalt);
const ownerVerifier = await passwordVerifier(ownerProof, verifierSalt);
const demoVerifier = await passwordVerifier(demoProof, verifierSalt);

const sampleAnswers = [
  'Nguyễn Đức Anh',
  'THPT Lê Hồng Phong',
  'Cô Trần Thị Điệp',
];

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

test('secret questions keep Vietnamese diacritics while ignoring case, extra spaces, and Unicode NFD/NFC', () => {
  assert.deepEqual(SECRET_QUESTIONS, [
    'Tên học sinh mà bạn yêu quý nhất',
    'Tên ngôi trường mà bạn yêu quý nhất',
    'Tên người thầy/cô mà bạn yêu quý nhất',
  ]);
  assert.equal(normalizeSecretAnswer('  Nguyễn   Đức   Anh  '), 'nguyễn đức anh');
  assert.equal(normalizeSecretAnswer('NGUYỄN ĐỨC ANH'), 'nguyễn đức anh');
  assert.equal(normalizeSecretAnswer('Nguye\u0302\u0303n \u0110u\u031b\u0301c Anh'), 'nguyễn đức anh');
  assert.notEqual(normalizeSecretAnswer('Nguyen Duc Anh'), 'nguyễn đức anh');
  assert.equal(normalizeSecretAnswer('Cô Trần Thị Điệp'), 'cô trần thị điệp');
  assert.equal(normalizeSecretAnswer('   '), '');
  assert.deepEqual(normalizeSecretAnswers(sampleAnswers), [
    'nguyễn đức anh',
    'thpt lê hồng phong',
    'cô trần thị điệp',
  ]);
  assert.equal(normalizeSecretAnswers(['a', 'b']), null);
  assert.equal(normalizeSecretAnswers(['a', '   ', 'c']), null);
  assert.equal(normalizeSecretAnswers(['a', 'b', 'x'.repeat(101)]), null);
  assert.equal(normalizeSecretAnswers(['a', 'b\nline', 'c']), null);
});

test('teacher signup uses email only with 3 accented secret questions and supports password recovery', async t => {
  const f = fixture(t);

  assert.equal((await f.send('/forgot')).status, 200);

  // Missing or invalid email rejected
  assert.equal((await f.send('/api/auth/register', 'POST', {
    displayName: 'Cô Lan', email: 'co.lan', salt: teacherSalt, proof: teacherProof,
    securityAnswers: sampleAnswers,
  })).status, 400);
  assert.equal((await f.send('/api/auth/register', 'POST', {
    displayName: 'Cô Lan', email: 'OWNER@EXAMPLE.TEST', salt: teacherSalt, proof: teacherProof,
    securityAnswers: sampleAnswers,
  })).status, 409);

  // Missing or incomplete secret answers rejected
  assert.equal((await f.send('/api/auth/register', 'POST', {
    displayName: 'Cô Lan', email: 'colan@gmail.com', salt: teacherSalt, proof: teacherProof,
  })).status, 400);
  assert.equal((await f.send('/api/auth/register', 'POST', {
    displayName: 'Cô Lan', email: 'colan@gmail.com', salt: teacherSalt, proof: teacherProof,
    securityAnswers: ['Minh An', '', 'Cô Hương'],
  })).status, 400);

  // Valid signup with email + 3 secret questions
  const regRes = await f.send('/api/auth/register', 'POST', {
    displayName: 'Cô Lan', email: ' CoLan@Gmail.com ', salt: teacherSalt, proof: teacherProof,
    securityAnswers: sampleAnswers,
  });
  assert.equal(regRes.status, 201);
  const regBody = await regRes.json();
  assert.equal(regBody.email, 'colan@gmail.com');
  assert.equal('recoveryKey' in regBody, false);
  const firstCookie = regRes.headers.get('set-cookie').split(';')[0];

  // Raw answers are NEVER stored in DB
  const recRow = f.db.prepare('SELECT * FROM account_recovery').get();
  assert.equal(recRow.email, 'colan@gmail.com');
  assert.ok(recRow.recovery_salt.startsWith('sq1:'));
  assert.match(recRow.recovery_verifier, /^[a-f0-9]{64}$/);
  assert.ok(!recRow.recovery_verifier.includes('nguyễn'));

  // Login works using email (case-insensitive) via options + login
  const optRes = await f.send('/api/auth/options?email=COLAN@GMAIL.COM');
  assert.equal((await optRes.json()).salt, teacherSalt);
  const emailLogin = await f.send('/api/auth/login', 'POST', { email: 'COLAN@GMAIL.COM', proof: teacherProof });
  assert.equal(emailLogin.status, 200);
  const secondCookie = emailLogin.headers.get('set-cookie').split(';')[0];

  // Account info reflects email and configured secret questions
  const acct = await (await f.send('/api/auth/account', 'GET', undefined, firstCookie)).json();
  assert.equal(acct.email, 'colan@gmail.com');
  assert.equal(acct.hasSecurityQuestions, true);

  // Unaccented answers fail (accents are required!)
  const noAccentRecover = await f.send('/api/auth/recover', 'POST', {
    email: 'colan@gmail.com',
    securityAnswers: ['nguyen duc anh', 'thpt le hong phong', 'co tran thi diep'],
    newSalt,
    newProof: recoveredProof,
  });
  assert.equal(noAccentRecover.status, 401);

  // Accented answers with different casing/spaces succeed, reset password, and revoke old sessions
  const okRecover = await f.send('/api/auth/recover', 'POST', {
    email: 'COLAN@GMAIL.COM',
    securityAnswers: ['  nguyễn  đức anh ', 'thpt lê hồng phong', 'CÔ TRẦN THỊ ĐIỆP'],
    newSalt,
    newProof: recoveredProof,
  });
  assert.equal(okRecover.status, 200);
  const recData = await okRecover.json();
  assert.equal(recData.email, 'colan@gmail.com');
  const recoveredCookie = okRecover.headers.get('set-cookie').split(';')[0];

  // Old sessions are invalidated; new session works
  assert.equal((await f.send('/api/auth/account', 'GET', undefined, firstCookie)).status, 401);
  assert.equal((await f.send('/api/auth/account', 'GET', undefined, secondCookie)).status, 401);
  assert.equal((await f.send('/api/auth/account', 'GET', undefined, recoveredCookie)).status, 200);

  // Old password no longer works; new password works
  assert.equal((await f.send('/api/auth/login', 'POST', { email: 'colan@gmail.com', proof: teacherProof })).status, 401);
  assert.equal((await f.send('/api/auth/login', 'POST', { email: 'colan@gmail.com', proof: recoveredProof })).status, 200);

  // Secret questions remain valid for future recovery
  assert.equal((await f.send('/api/auth/recover', 'POST', {
    email: 'colan@gmail.com',
    securityAnswers: sampleAnswers,
    newSalt: teacherSalt,
    newProof: teacherProof,
  })).status, 200);
});

test('legacy owner logs in by email, sets 3 secret questions, and teacher email change updates login email; demo is blocked and recovery is rate-limited', async t => {
  const f = fixture(t);

  // Simulate an existing legacy recovery-key row (non-sq1 salt)
  f.db.prepare("INSERT INTO account_recovery (user_id,auth_source,email,recovery_salt,recovery_verifier,created_at,updated_at) VALUES ('owner','legacy','owner@example.test',?,?,?,?)")
    .run('aa'.repeat(32), 'bb'.repeat(32), '2026-11-19T00:00:00Z', '2026-11-19T00:00:00Z');

  // Legacy username login without email is rejected; email login succeeds
  assert.equal((await f.send('/api/auth/login', 'POST', { email: 'truong', proof: ownerProof })).status, 401);
  const ownerLogin = await f.send('/api/auth/login', 'POST', { email: 'owner@example.test', proof: ownerProof });
  assert.equal(ownerLogin.status, 200);
  const ownerCookie = ownerLogin.headers.get('set-cookie').split(';')[0];
  const initialAcct = await (await f.send('/api/auth/account', 'GET', undefined, ownerCookie)).json();
  assert.equal(initialAcct.hasSecurityQuestions, false);
  assert.equal(initialAcct.email, 'owner@example.test');

  // Wrong current password rejected
  assert.equal((await f.send('/api/auth/recovery/questions', 'POST', {
    currentProof: teacherProof, securityAnswers: sampleAnswers,
  }, ownerCookie)).status, 401);

  // Owner configures 3 secret questions
  const setSq = await f.send('/api/auth/recovery/questions', 'POST', {
    currentProof: ownerProof, securityAnswers: sampleAnswers,
  }, ownerCookie);
  assert.equal(setSq.status, 200);
  const updatedAcct = await (await f.send('/api/auth/account', 'GET', undefined, ownerCookie)).json();
  assert.equal(updatedAcct.hasSecurityQuestions, true);

  // Owner recovers password using accented secret questions
  const recOwner = await f.send('/api/auth/recover', 'POST', {
    email: 'owner@example.test',
    securityAnswers: ['nguyễn đức anh', 'thpt lê hồng phong', 'cô trần thị điệp'],
    newSalt,
    newProof: recoveredProof,
  });
  assert.equal(recOwner.status, 200);
  assert.equal((await f.send('/api/auth/login', 'POST', { email: 'owner@example.test', proof: recoveredProof })).status, 200);

  // Teacher updates login email; old email stops working, new email works
  const reg = await f.send('/api/auth/register', 'POST', {
    email: 'co.hoa@edu.vn', displayName: 'Cô Hoa', salt: teacherSalt, proof: teacherProof,
    securityAnswers: ['Bé Bông', 'Tiểu học Kim Đồng', 'Cô Hạnh'],
  });
  const hoaCookie = reg.headers.get('set-cookie').split(';')[0];
  assert.equal((await f.send('/api/auth/email', 'POST', { email: '', currentProof: teacherProof }, hoaCookie)).status, 400);
  const updEmail = await f.send('/api/auth/email', 'POST', { email: 'cohoa.new@edu.vn', currentProof: teacherProof }, hoaCookie);
  assert.equal(updEmail.status, 200);
  assert.equal((await f.send('/api/auth/login', 'POST', { email: 'co.hoa@edu.vn', proof: teacherProof })).status, 401);
  assert.equal((await f.send('/api/auth/login', 'POST', { email: 'cohoa.new@edu.vn', proof: teacherProof })).status, 200);

  // Demo account is blocked from secret questions / email changes
  const demoLogin = await f.send('/api/auth/login', 'POST', { email: 'demo', proof: demoProof });
  assert.equal(demoLogin.status, 200);
  const demoCookie = demoLogin.headers.get('set-cookie').split(';')[0];
  assert.equal((await f.send('/api/auth/recovery/questions', 'POST', { currentProof: demoProof, securityAnswers: sampleAnswers }, demoCookie)).status, 403);
  assert.equal((await f.send('/api/auth/email', 'POST', { email: 'demo2@test.vn', currentProof: demoProof }, demoCookie)).status, 403);

  // Rate limit blocks after 5 recovery attempts from same IP
  for (let i = 0; i < 5; i++) {
    const r = await f.send('/api/auth/recover', 'POST', {
      email: 'cohoa.new@edu.vn',
      securityAnswers: ['Sai 1', 'Sai 2', 'Sai 3'],
      newSalt,
      newProof: recoveredProof,
    }, '', { 'cf-connecting-ip': '203.0.113.99' });
    assert.equal(r.status, 401);
  }
  const limited = await f.send('/api/auth/recover', 'POST', {
    email: 'cohoa.new@edu.vn',
    securityAnswers: ['Bé Bông', 'Tiểu học Kim Đồng', 'Cô Hạnh'],
    newSalt,
    newProof: recoveredProof,
  }, '', { 'cf-connecting-ip': '203.0.113.99' });
  assert.equal(limited.status, 429);
});

test('browser auth.js uses email-only register/forgot with 8-char password, accented answers, and demo button', async t => {
  const f = fixture(t);
  const elements = new Map();
  let cookie = '', destination = '';
  function node() {
    return {
      hidden: true, textContent: '', dataset: {}, elements: {}, events: {},
      addEventListener(type, fn) { this.events[type] = fn; },
      reset() {}, disabled: false,
    };
  }
  const document = {
    title: '',
    querySelector(sel) { if (!elements.has(sel)) elements.set(sel, node()); return elements.get(sel); },
    querySelectorAll() { return []; },
  };
  const fetch = async (path, options = {}) => {
    const r = await f.send(path, options.method || 'GET', options.body ? JSON.parse(options.body) : undefined, cookie);
    const next = r.headers.get('set-cookie');
    if (next) cookie = next.split(';')[0];
    return r;
  };
  const source = readFileSync(new URL('../cloudflare/public/auth.js', import.meta.url), 'utf8').replace(/\binit\(\);\s*$/, '') + '\nglobalThis.harness={init};';
  const context = vm.createContext({
    document, fetch,
    location: { href: 'https://hofuda.test/register', replace(v) { destination = v; } },
    crypto, TextEncoder, Uint8Array, URL, Array, encodeURIComponent,
  });
  vm.runInContext(source, context);
  await context.harness.init();

  // 7-char password rejected client-side
  const regForm = elements.get('#register-form');
  regForm.elements = {
    displayName: { value: 'Cô Nga' },
    email: { value: 'conga@gmail.com' },
    password: { value: '1234567' },
    confirmPassword: { value: '1234567' },
    sq1: { value: 'Bé An' },
    sq2: { value: 'Trường Hồng Hà' },
    sq3: { value: 'Cô Bích' },
  };
  await regForm.events.submit({ preventDefault() {}, currentTarget: regForm });
  assert.match(elements.get('#message').textContent, /ít nhất 8 ký tự/);
  assert.equal(destination, '');

  // 8-char password + 3 accented answers succeeds
  regForm.elements.password.value = 'MatKhau8';
  regForm.elements.confirmPassword.value = 'MatKhau8';
  await regForm.events.submit({ preventDefault() {}, currentTarget: regForm });
  assert.equal(destination, '/');

  // Switch to unauthenticated /forgot and reset password with accented answers (different case)
  cookie = '';
  destination = '';
  context.location.href = 'https://hofuda.test/forgot';
  await context.harness.init();
  const forgotForm = elements.get('#forgot-form');
  assert.equal(forgotForm.hidden, false);
  forgotForm.elements = {
    email: { value: 'conga@gmail.com' },
    sq1: { value: 'bé an' },
    sq2: { value: 'TRƯỜNG HỒNG HÀ' },
    sq3: { value: 'cô bích' },
    newPassword: { value: 'Moi12345' },
    confirmPassword: { value: 'Moi12345' },
  };
  await forgotForm.events.submit({ preventDefault() {}, currentTarget: forgotForm });
  assert.equal(destination, '/');

  // Verify new 8-char password logs in via email
  const opts = await (await f.send('/api/auth/options?email=conga@gmail.com')).json();
  const nextProof = await passwordProof('Moi12345', opts.salt);
  assert.equal((await f.send('/api/auth/login', 'POST', { email: 'conga@gmail.com', proof: nextProof })).status, 200);

  // Verify demo button still works without needing email input
  cookie = '';
  destination = '';
  await elements.get('#try-demo').events.click();
  assert.equal(destination, '/');
  const status = await (await f.send('/api/auth/status', 'GET', undefined, cookie)).json();
  assert.equal(status.demoAccount, true);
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
