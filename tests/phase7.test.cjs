'use strict';
// Real-PostgreSQL tests for password reset: emailed links, admin-issued links,
// one-time use, expiry, throttling and no account enumeration. Email is faked.
process.env.NODE_ENV = 'test';
process.env.RESEND_API_KEY = 'test_key';
process.env.EMAIL_FROM = 'Sokal Bela <test@example.com>';
process.env.SITE_URL = 'https://shop.example.com';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const auth = require('../lib/v2-handlers/auth');
const admin = require('../lib/v2-handlers/manage');

const conn = new Pool({ connectionString: process.env.DATABASE_URL, ssl: false });
let ipn = 1;
async function call(fn, method, { body = {}, query = {}, cookie = '' } = {}) {
  const addr = '10.77.' + Math.floor(ipn / 250) + '.' + (ipn++ % 250 + 1);
  const req = { method, body, query, headers: { host: 'localhost:8787', 'x-forwarded-for': addr, cookie }, socket: { remoteAddress: addr } };
  const out = { headers: {} };
  const res = { status(s) { out.status = s; return this; }, json(p) { out.payload = p; return this; }, setHeader(k, v) { out.headers[k] = v; } };
  await fn(req, res);
  if (out.headers['Set-Cookie']) out.cookie = out.headers['Set-Cookie'].split(';')[0];
  return out;
}
const sent = [];
globalThis.fetch = async (url, opts) => {
  assert.equal(url, 'https://api.resend.com/emails');
  sent.push(JSON.parse(opts.body));
  return { ok: true, status: 200, json: async () => ({ id: 'em_1' }) };
};
const phone = () => '9' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
async function signup(extra = {}) {
  const p = phone(), pw = 'old-password-1';
  const r = await call(auth, 'POST', { query: { action: 'signup' }, body: { name: 'Reset Tester', phone: p, password: pw, ...extra } });
  assert.equal(r.status, 201, JSON.stringify(r.payload));
  return { phone: p, pw, cookie: r.cookie };
}
const forgot = p => call(auth, 'POST', { query: { action: 'forgot' }, body: { phone: p } });
const reset = (token, newPassword) => call(auth, 'POST', { query: { action: 'reset' }, body: { token, newPassword } });
const login = (p, password) => call(auth, 'POST', { query: { action: 'login' }, body: { phone: p, password } });
const tokenFrom = mail => /#reset=([A-Za-z0-9_-]+)/.exec(mail.text)[1];

test.after(() => conn.end());

test('emailed link resets the password once and signs out every device', async () => {
  const u = await signup({ email: 'rt' + Date.now() + '@example.com' });
  sent.length = 0;
  const f = await forgot(u.phone);
  assert.equal(f.status, 200); assert.deepEqual(f.payload, { ok: true });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to.length, 1);
  assert.match(sent[0].text, /^[\s\S]*https:\/\/shop\.example\.com\/#reset=/m);
  const token = tokenFrom(sent[0]);
  const stored = (await conn.query("SELECT token_hash FROM password_resets WHERE source='email' ORDER BY id DESC LIMIT 1")).rows[0].token_hash;
  assert.notEqual(stored, token, 'only a hash is stored');

  assert.equal((await reset(token, 'short')).status, 400, 'weak password rejected');
  const ok = await reset(token, 'brand-new-pass-9');
  assert.equal(ok.status, 200);
  assert.equal((await login(u.phone, u.pw)).status, 401, 'old password no longer works');
  assert.equal((await login(u.phone, 'brand-new-pass-9')).status, 200);
  const me = await call(auth, 'GET', { query: { action: 'me' }, cookie: u.cookie });
  assert.equal(me.payload.user, null, 'old sessions are signed out');
  const again = await reset(token, 'another-pass-77');
  assert.equal(again.status, 400); assert.equal(again.payload.code, 'RESET_INVALID');
});

test('forgot never reveals whether an account or email exists', async () => {
  const noEmail = await signup();
  sent.length = 0;
  const a = await forgot(noEmail.phone), b = await forgot(phone());
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.deepEqual(a.payload, b.payload);
  assert.equal(sent.length, 0, 'no email without an address on file');
});

test('at most 3 emailed links per phone per hour, and a newer link cancels the older', async () => {
  const u = await signup({ email: 'th' + Date.now() + '@example.com' });
  sent.length = 0;
  for (let i = 0; i < 4; i++) assert.equal((await forgot(u.phone)).status, 200);
  assert.equal(sent.length, 3);
  const first = tokenFrom(sent[0]), last = tokenFrom(sent[2]);
  assert.equal((await reset(first, 'whatever-pass-1')).status, 400, 'older link cancelled');
  assert.equal((await reset(last, 'whatever-pass-1')).status, 200);
});

test('expired and made-up tokens are refused', async () => {
  const u = await signup({ email: 'ex' + Date.now() + '@example.com' });
  sent.length = 0; await forgot(u.phone);
  const token = tokenFrom(sent[0]);
  await conn.query("UPDATE password_resets SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_id=(SELECT id FROM users WHERE phone=$1)", [u.phone]);
  assert.equal((await reset(token, 'valid-password-1')).status, 400);
  assert.equal((await reset('x'.repeat(43), 'valid-password-1')).status, 400);
  assert.equal((await login(u.phone, u.pw)).status, 200, 'password unchanged');
});

test('admin can issue a one-time link for a customer without email; admin accounts are excluded', async () => {
  const boss = await signup();
  await conn.query("UPDATE users SET role='admin' WHERE phone=$1", [boss.phone]);
  const customer = await signup();
  const id = (await conn.query('SELECT id::text FROM users WHERE phone=$1', [customer.phone])).rows[0].id;

  const denied = await call(admin, 'POST', { query: { action: 'reset-link' }, body: { id }, cookie: customer.cookie });
  assert.equal(denied.status, 403);

  const one = await call(admin, 'POST', { query: { action: 'reset-link' }, body: { id }, cookie: boss.cookie });
  assert.equal(one.status, 200); assert.equal(one.payload.phone, customer.phone); assert.equal(one.payload.minutes, 120);
  const two = await call(admin, 'POST', { query: { action: 'reset-link' }, body: { id }, cookie: boss.cookie });
  assert.equal((await reset(one.payload.token, 'first-link-pass-1')).status, 400, 'earlier link cancelled');
  assert.equal((await reset(two.payload.token, 'second-link-pass-1')).status, 200);
  assert.equal((await login(customer.phone, 'second-link-pass-1')).status, 200);

  const bossId = (await conn.query('SELECT id::text FROM users WHERE phone=$1', [boss.phone])).rows[0].id;
  const refused = await call(admin, 'POST', { query: { action: 'reset-link' }, body: { id: bossId }, cookie: boss.cookie });
  assert.equal(refused.status, 404, 'admins use the emailed flow instead');
  const audit = await conn.query("SELECT detail FROM auth_logs WHERE event='admin_action' AND detail LIKE $1", ['reset link issued for ' + customer.phone]);
  assert.ok(audit.rowCount >= 2, 'admin issuing is audit-logged');
});

test('an admin with an email can reset their own password', async () => {
  const boss = await signup({ email: 'adm' + Date.now() + '@example.com' });
  await conn.query("UPDATE users SET role='admin' WHERE phone=$1", [boss.phone]);
  sent.length = 0; await forgot(boss.phone);
  assert.equal(sent.length, 1);
  assert.equal((await reset(tokenFrom(sent[0]), 'admin-new-pass-1')).status, 200);
  assert.equal((await login(boss.phone, 'admin-new-pass-1')).status, 200);
});
