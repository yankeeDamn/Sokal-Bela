'use strict';
// Real-PostgreSQL tests for Gatepass, delivery dates, weekday plans, surprise
// gifts, new categories and their admin actions. Cashfree is faked.
process.env.NODE_ENV = 'test';
process.env.CASHFREE_APP_ID = 'test_app';
process.env.CASHFREE_SECRET_KEY = 'test_secret_key_value';
process.env.CASHFREE_ENV = 'sandbox';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Pool } = require('pg');
const auth = require('../lib/v2-handlers/auth');
const account = require('../lib/v2-handlers/account');
const admin = require('../lib/v2-handlers/manage');
const orders = require('../lib/v2-handlers/orders');
const subs = require('../lib/v2-handlers/subscriptions');
const payments = require('../lib/v2-handlers/payments');
const products = require('../lib/v2-handlers/products');
const settings = require('../lib/v2-handlers/settings');
const alerts = require('../lib/order-alerts');
const cashfree = require('../lib/cashfree');
const bill = require('../lib/billing');

const conn = new Pool({ connectionString: process.env.DATABASE_URL, ssl: false });
let ipn = 1;
async function call(fn, method, { body = {}, query = {}, cookie = '' } = {}) {
  const addr = '10.66.' + Math.floor(ipn / 250) + '.' + (ipn++ % 250 + 1);
  const req = { method, body, query, headers: { host: 'localhost:8787', 'x-forwarded-for': addr, cookie }, socket: { remoteAddress: addr } };
  const out = { headers: {} };
  const res = { status(s) { out.status = s; return this; }, json(p) { out.payload = p; return this; }, setHeader(k, v) { out.headers[k] = v; } };
  await fn(req, res);
  if (out.headers['Set-Cookie']) out.cookie = out.headers['Set-Cookie'].split(';')[0];
  return out;
}
const gateway = new Map();
cashfree.http.fetch = async (url, opts) => {
  const path = new URL(url).pathname.replace('/pg', '');
  if (opts.method === 'POST') {
    const b = JSON.parse(opts.body);
    gateway.set(b.order_id, { amount: b.order_amount, status: 'ACTIVE' });
    return { ok: true, status: 200, json: async () => ({ cf_order_id: 'cf', payment_session_id: 'sess_' + b.order_id }) };
  }
  const m = path.match(/^\/orders\/([^/]+)(\/payments)?$/), o = gateway.get(decodeURIComponent(m[1]));
  return { ok: true, status: 200, json: async () => m[2] ? [] : { order_status: o.status, order_amount: o.amount } };
};

const phone = () => '9' + String(crypto.randomInt(1e9)).padStart(9, '0');
async function signup(name = 'Asha') {
  const p = phone();
  const r = await call(auth, 'POST', { query: { action: 'signup' }, body: { name, phone: p, password: 'correct horse 9', website: '' } });
  assert.equal(r.status, 201, JSON.stringify(r.payload));
  return { phone: p, cookie: r.cookie, id: r.payload.user.id };
}
async function boss() {
  const u = await signup('Boss');
  await conn.query("UPDATE users SET role='admin' WHERE id=$1", [u.id]);
  return u;
}
async function product(kind, price = 400, stock = 50) {
  const name = 'P6 ' + kind + ' ' + crypto.randomBytes(4).toString('hex');
  return (await conn.query("INSERT INTO products(name_en,name_bn,kind,category,unit,price,stock,active) VALUES($1,$1,$2,'T','pack',$3,$4,TRUE) RETURNING id::text", [name, kind, price, stock])).rows[0].id;
}
const stockOf = async id => (await conn.query('SELECT stock FROM products WHERE id=$1', [id])).rows[0].stock;
const buyer = u => ({ customerName: 'Asha', phone: u ? u.phone : phone(), address: 'Buyer lane', pincode: '731224', deliverySlot: '7-9 AM', website: '' });
const today = bill.istToday(), day = n => bill.addDays(today, n);
const adminPost = (a, action, body) => call(admin, 'POST', { cookie: a.cookie, query: { action }, body });
const adminGet = (a, action, query = {}) => call(admin, 'GET', { cookie: a.cookie, query: { action, ...query } });
const requireGatepass = (a, required) => adminPost(a, 'gatepass-settings', { required, fee: 199, days: 30 });
const recipient = () => ({ recipientName: 'Mitali', recipientPhone: '9000000001', recipientAddress: 'Recipient road', recipientPincode: '731224', cakeMessage: 'Happy Birthday', giftNote: 'With love', deliveryDate: day(3), timeSlot: '16:00-19:00' });

test.before(async () => {
  await conn.query("UPDATE settings SET value='300'::jsonb WHERE key='min_order'");
  await conn.query("UPDATE settings SET value='500'::jsonb WHERE key='free_delivery_min'");
  await conn.query("UPDATE settings SET value='20'::jsonb WHERE key='delivery_fee'");
  await conn.query("INSERT INTO settings(key,value) VALUES('online_payments_enabled','true'::jsonb) ON CONFLICT(key) DO UPDATE SET value='true'::jsonb");
});
test.after(async () => {
  await conn.query("UPDATE settings SET value='false'::jsonb WHERE key IN ('gatepass_required','online_payments_enabled')");
  await conn.query("UPDATE settings SET value='0'::jsonb WHERE key='delivery_fee'");
  await conn.end();
});

test('new categories are public, orderable and the shop number is updated', async () => {
  for (const kind of ['eggs', 'chicken', 'mutton', 'cake']) {
    const id = await product(kind);
    const r = await call(products, 'GET', { query: { kind } });
    assert.ok(r.payload.products.some(p => p.id === id && p.kind === kind));
  }
  const s = await call(settings, 'GET');
  assert.equal(s.payload.settings.shopPhone, '9563948476');
  assert.deepEqual(s.payload.settings.gatepass, { required: false, fee: 199, days: 30 });
});

test('with the Gatepass off, a guest order behaves as before', async () => {
  const id = await product('vegetable');
  const r = await call(orders, 'POST', { body: { ...buyer(), items: [{ productId: id, qty: 1 }] } });
  assert.equal(r.status, 201, JSON.stringify(r.payload));
  assert.equal(r.payload.orders, undefined);
  const row = (await conn.query('SELECT delivery_slot,delivery_date,is_surprise_gift FROM orders WHERE order_no=$1', [r.payload.orderNo])).rows[0];
  assert.deepEqual(row, { delivery_slot: '7-9 AM', delivery_date: null, is_surprise_gift: false });
});

test('required Gatepass blocks orders and passes until paid; amount comes from the server', async () => {
  const a = await boss(), u = await signup(), veg = await product('vegetable'), milk = await product('dairy');
  assert.equal((await requireGatepass(u, true)).status, 403);
  assert.equal((await requireGatepass(a, true)).status, 200);
  const order = cookie => call(orders, 'POST', { cookie, body: { ...buyer(u), items: [{ productId: veg, qty: 1 }] } });
  assert.equal((await order('')).status, 401);
  const blocked = await order(u.cookie);
  assert.equal(blocked.status, 403); assert.equal(blocked.payload.code, 'GATEPASS_REQUIRED');
  assert.equal(await stockOf(veg), 50);
  const pass = { ...buyer(u), slot: '06:00-08:00', frequency: 'daily', startDate: today, items: [{ productId: milk, qty: 1 }] };
  assert.equal((await call(subs, 'POST', { cookie: u.cookie, body: pass })).status, 403);

  const pay = await call(payments, 'POST', { cookie: u.cookie, query: { action: 'gatepass' }, body: { amount: 1, website: '' } });
  assert.equal(pay.status, 200, JSON.stringify(pay.payload));
  const ref = pay.payload.paymentRef;
  assert.equal(gateway.get(ref).amount, 199);
  let mine = await call(account, 'GET', { cookie: u.cookie, query: { section: 'gatepass' } });
  assert.deepEqual(mine.payload.gatepass, { hasGatepass: false, gatepassExpiryDate: null, paymentStatus: 'pending' });
  assert.equal((await order(u.cookie)).status, 403, 'unpaid session must not unlock');

  gateway.get(ref).status = 'PAID';
  const v = await call(payments, 'GET', { query: { action: 'verify', ref } });
  assert.equal(v.payload.status, 'paid'); assert.equal(v.payload.gatepass, true);
  await call(payments, 'GET', { query: { action: 'verify', ref } });
  mine = await call(account, 'GET', { cookie: u.cookie, query: { section: 'gatepass' } });
  assert.deepEqual(mine.payload.gatepass, { hasGatepass: true, gatepassExpiryDate: day(29), paymentStatus: 'paid' });
  assert.equal((await order(u.cookie)).status, 201);
  assert.equal((await call(subs, 'POST', { cookie: u.cookie, body: pass })).status, 201);
  const ledger = await adminGet(a, 'payments');
  assert.ok(ledger.payload.payments.some(p => p.payment_ref === ref && p.gatepass_id && p.customer === 'Asha'));
  await requireGatepass(a, false);
});

test('expired gateway session marks the Gatepass payment failed', async () => {
  const a = await boss(), u = await signup();
  await requireGatepass(a, true);
  const pay = await call(payments, 'POST', { cookie: u.cookie, query: { action: 'gatepass' }, body: { website: '' } });
  gateway.get(pay.payload.paymentRef).status = 'EXPIRED';
  await call(payments, 'GET', { query: { action: 'verify', ref: pay.payload.paymentRef } });
  const mine = await call(account, 'GET', { cookie: u.cookie, query: { section: 'gatepass' } });
  assert.deepEqual(mine.payload.gatepass, { hasGatepass: false, gatepassExpiryDate: null, paymentStatus: 'failed' });
  await requireGatepass(a, false);
});

test('admin activates, renews, revokes and lists Gatepasses', async () => {
  const a = await boss(), u = await signup('Member');
  const status = async () => (await call(account, 'GET', { cookie: u.cookie, query: { section: 'gatepass' } })).payload.gatepass;
  assert.equal((await adminPost(u, 'gatepass-grant', { userId: u.id, payment: 'paid' })).status, 403);
  assert.equal((await adminPost(a, 'gatepass-grant', { userId: u.id, payment: 'maybe' })).status, 400);
  assert.equal((await adminPost(a, 'gatepass-grant', { userId: u.id, payment: 'paid' })).status, 200);
  assert.equal((await status()).gatepassExpiryDate, day(29));
  assert.equal((await adminPost(a, 'gatepass-grant', { userId: u.id, payment: 'waived' })).status, 200);
  assert.equal((await status()).gatepassExpiryDate, day(59), 'renewal adds to the remaining days');
  const list = await adminGet(a, 'gatepasses', { q: u.phone });
  assert.equal(list.status, 200, JSON.stringify(list.payload));
  assert.equal(list.payload.members[0].has_gatepass, true);
  assert.equal(list.payload.members[0].payment_status, 'waived');
  assert.equal((await adminPost(a, 'gatepass-revoke', { userId: u.id })).status, 200);
  assert.equal((await status()).hasGatepass, false);
  assert.equal((await adminPost(a, 'gatepass-revoke', { userId: u.id })).status, 409);
});

test('several dates create one order per date with stock, fees and validation', async () => {
  const a = await boss(), id = await product('vegetable', 400, 10);
  const body = dates => ({ ...buyer(), items: [{ productId: id, qty: 2 }, ], deliverySchedule: { type: 'dates', dates } });
  const one = await product('vegetable', 350, 10);
  const r = await call(orders, 'POST', { body: { ...buyer(), items: [{ productId: one, qty: 1 }], deliverySchedule: { type: 'dates', dates: [day(4), day(2), day(4)] } } });
  assert.equal(r.status, 201, JSON.stringify(r.payload));
  assert.deepEqual(r.payload.orders.map(o => o.date), [day(2), day(4)]);
  assert.equal(r.payload.total, '740.00'); assert.equal(r.payload.deliveryFee, '40.00');
  assert.equal(await stockOf(one), 8);
  const rows = (await conn.query("SELECT order_no,total::text,delivery_date::text AS d,delivery_slot,delivery_schedule FROM orders WHERE delivery_schedule->>'groupRef'=$1 ORDER BY delivery_date", [r.payload.orderNo])).rows;
  assert.equal(rows.length, 2); assert.equal(rows[0].total, '370.00');
  assert.equal(rows[1].delivery_slot, day(4) + ' · 7-9 AM'); assert.equal(rows[1].delivery_schedule.sequence, 2);
  assert.equal((await call(orders, 'POST', { body: body([day(1), day(2), day(3), day(4), day(5), day(6)]) })).status, 409, '12 units from stock 10');
  assert.equal(await stockOf(id), 10);
  for (const dates of [[], [day(-1)], [day(61)], ['2026-02-31'], [0, 1, 2, 3, 4, 5, 6, 7].map(day)])
    assert.equal((await call(orders, 'POST', { body: body(dates) })).status, 400, JSON.stringify(dates));
  const online = await call(orders, 'POST', { body: { ...body([day(1), day(2)]), paymentMethod: 'online' } });
  assert.equal(online.status, 400);
  assert.equal((await call(orders, 'POST', { body: { ...buyer(), items: [{ productId: id, qty: 1 }], deliverySchedule: { type: 'weekly' } } })).status, 400);
  const filtered = await adminGet(a, 'orders', { date: day(4), q: rows[1].order_no });
  assert.equal(filtered.payload.orders[0].delivery_date, day(4));
  const run = await adminGet(a, 'deliveries');
  assert.ok(run.payload.scheduled.some(o => o.order_no === rows[0].order_no));
});

test('surprise cake goes to the recipient, is flagged, and COD is not auto-marked paid', async () => {
  const a = await boss(), u = await signup(), cake = await product('cake', 600), veg = await product('vegetable', 600);
  const body = (items, g = recipient()) => ({ ...buyer(u), deliverySlot: undefined, items, isSurpriseGift: true, giftDetails: g });
  assert.equal((await call(orders, 'POST', { body: body([{ productId: veg, qty: 1 }]) })).status, 400, 'needs a cake');
  // Cakes are only sold as gifts, and only on their own.
  const plain = { ...buyer(u), items: [{ productId: cake, qty: 1 }] };
  const noGift = await call(orders, 'POST', { cookie: u.cookie, body: plain });
  assert.equal(noGift.status, 400); assert.equal(noGift.payload.code, 'GIFT_REQUIRED');
  const mixed = await call(orders, 'POST', { cookie: u.cookie, body: body([{ productId: cake, qty: 1 }, { productId: veg, qty: 1 }]) });
  assert.equal(mixed.status, 400); assert.equal(mixed.payload.code, 'CAKE_ALONE');
  for (const bad of [{ deliveryDate: today }, { recipientPhone: '123' }, { timeSlot: 'whenever' }, { recipientName: '' }])
    assert.equal((await call(orders, 'POST', { body: body([{ productId: cake, qty: 1 }], { ...recipient(), ...bad }) })).status, 400, JSON.stringify(bad));
  assert.equal((await call(orders, 'POST', { body: body([{ productId: cake, qty: 1 }], { ...recipient(), recipientPincode: '999999' }) })).status, 422);
  const r = await call(orders, 'POST', { cookie: u.cookie, body: body([{ productId: cake, qty: 1 }]) });
  assert.equal(r.status, 201, JSON.stringify(r.payload));
  assert.equal(r.payload.isSurpriseGift, true);
  const row = (await adminGet(a, 'orders', { q: r.payload.orderNo, gift: '1' })).payload.orders[0];
  assert.equal(row.address, 'Recipient road'); assert.equal(row.phone, u.phone);
  assert.equal(row.delivery_date, day(3));
  assert.equal(row.gift_details.buyerAddress, 'Buyer lane');
  assert.equal(row.gift_details.cakeMessage, 'Happy Birthday');
  const mine = await call(account, 'GET', { cookie: u.cookie, query: { section: 'orders' } });
  assert.equal(mine.payload.orders[0].recipient_name, 'Mitali');
  await adminPost(a, 'order-status', { id: row.id, status: 'delivered' });
  assert.equal((await conn.query('SELECT payment_status FROM orders WHERE id=$1', [row.id])).rows[0].payment_status, 'unpaid');
  const email = alerts.buildEmail({ ...row, items: [], subtotal: 600, delivery_fee: 0, total: 600 });
  assert.match(email.subject, /Surprise gift/); assert.match(email.text, /Recipient: Mitali/);
});

test('weekday Morning Pass for eggs and vegetables; meat is not accepted', async () => {
  const a = await boss(), u = await signup(), eggs = await product('eggs', 60), veg = await product('vegetable', 40), meat = await product('chicken', 150);
  const days = [1, 3, 5];
  const body = { ...buyer(u), slot: '06:00-08:00', frequency: 'custom', weekdays: days, startDate: today, items: [{ productId: eggs, qty: 1 }, { productId: veg, qty: 1 }] };
  assert.equal((await call(subs, 'POST', { cookie: u.cookie, body: { ...body, weekdays: [] } })).status, 400);
  assert.equal((await call(subs, 'POST', { cookie: u.cookie, body: { ...body, weekdays: [7] } })).status, 400);
  assert.equal((await call(subs, 'POST', { cookie: u.cookie, body: { ...body, items: [{ productId: meat, qty: 1 }] } })).status, 409);
  const r = await call(subs, 'POST', { cookie: u.cookie, body });
  assert.equal(r.status, 201, JSON.stringify(r.payload));
  const list = await adminGet(a, 'subscriptions', { status: 'pending' });
  const sub = list.payload.subscriptions.find(s => s.sub_code === r.payload.subscriptionCode);
  assert.deepEqual(sub.weekdays, days);
  await adminPost(a, 'subscription-status', { id: sub.id, status: 'active' });
  const due = (await adminGet(a, 'deliveries')).payload.deliveries.some(d => d.sub_code === sub.sub_code);
  assert.equal(due, days.includes(bill.weekday(today)));
  const mine = (await call(account, 'GET', { cookie: u.cookie, query: { section: 'passes' } })).payload.passes[0];
  const expected = bill.countDeliveries('custom', today, today, day(29), days);
  assert.equal(mine.nextPayment.deliveries, expected);
  assert.equal(bill.countDeliveries('custom', '2026-12-01', '2026-12-01', '2026-12-07', days), 3);
});

test('admin adds, edits, hides and reprices products in every category', async () => {
  const a = await boss();
  for (const kind of ['vegetable', 'dairy', 'newspaper', 'eggs', 'chicken', 'mutton', 'cake']) {
    const name = 'Adm ' + kind + crypto.randomBytes(3).toString('hex');
    assert.equal((await adminPost(a, 'product-create', { kind, name_en: name, name_bn: 'নাম', unit: 'pack', price: 10, stock: 5, active: true })).status, 200, kind);
    const p = (await adminGet(a, 'products', { kind })).payload.products.find(x => x.name_en === name);
    const edit = await adminPost(a, 'product-save', { id: p.id, price: 12, stock: 3, active: false, name_bn: 'নতুন', category: 'New', pack_size: '1 kg', unit: 'kg' });
    assert.equal(edit.status, 200, JSON.stringify(edit.payload));
    const after = (await conn.query('SELECT name_en,name_bn,category,pack_size,unit,price::text,stock,active FROM products WHERE id=$1', [p.id])).rows[0];
    assert.deepEqual(after, { name_en: name, name_bn: 'নতুন', category: 'New', pack_size: '1 kg', unit: 'kg', price: '12.00', stock: 3, active: false });
    assert.equal((await adminPost(a, 'product-save', { id: p.id, price: 12, stock: 3, active: true, unit: 'tonne' })).status, 400);
  }
});
