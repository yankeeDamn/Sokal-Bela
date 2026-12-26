'use strict';
// Contact form against a real PostgreSQL database with db/phase9.sql applied.
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('../lib/neon-core');
const inquiry = require('../api/inquiry');

async function send(body, ip = '10.9.9.1') {
  const req = { method: 'POST', body, headers: { host: 'localhost:8787', 'x-real-ip': ip, 'x-forwarded-for': ip }, socket: { remoteAddress: ip } };
  const out = {};
  const res = { status(s) { out.status = s; return this; }, json(p) { out.body = p; return this; }, setHeader() {} };
  await inquiry(req, res);
  return out;
}
const rows = async () => (await c.db().query("SELECT contact_name,phone,email,notes,status FROM bulk_requests WHERE request_type='contact' ORDER BY id")).rows;
const note = 'Do you deliver near the station?';

test.before(async () => {
  await c.db().query("DELETE FROM bulk_requests WHERE request_type='contact'");
  await c.db().query('DELETE FROM request_rate_limits');
});
test.after(() => c.db().end());

test('contact messages are saved with a phone, or with only an email', async () => {
  assert.equal((await send({ name: 'Mita', phone: '9876543210', message: note })).status, 200);
  assert.equal((await send({ name: 'Ravi', email: 'ravi@example.com', message: note })).status, 200);
  const saved = await rows();
  assert.deepEqual(saved.map(r => [r.contact_name, r.phone, r.email, r.status]),
    [['Mita', '9876543210', '', 'new'], ['Ravi', '', 'ravi@example.com', 'new']]);
});
test('invalid and honeypot submissions are not saved', async () => {
  const before = (await rows()).length;
  assert.equal((await send({ name: 'No Contact', message: note })).status, 400);
  assert.equal((await send({ name: 'Bot', phone: '9876543210', message: note, website: 'x' })).status, 200);
  assert.equal((await rows()).length, before);
});
test('a sixth message within the hour is refused', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await send({ name: 'Busy', phone: '9876543210', message: note }, '10.9.9.2')).status, 200);
  assert.equal((await send({ name: 'Busy', phone: '9876543210', message: note }, '10.9.9.2')).status, 429);
});
