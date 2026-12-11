'use strict';
// Real-PostgreSQL tests for the multi-vendor marketplace: shop registration,
// admin approval, per-shop catalogue and delivery rules, checkout isolation,
// seller data isolation and platform fees.
process.env.NODE_ENV = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const auth = require('../lib/v2-handlers/auth');
const seller = require('../lib/v2-handlers/seller');
const shopsApi = require('../lib/v2-handlers/shops');
const products = require('../lib/v2-handlers/products');
const orders = require('../lib/v2-handlers/orders');
const subs = require('../lib/v2-handlers/subscriptions');
const manage = require('../lib/v2-handlers/manage');
const bill = require('../lib/billing');
const payments = require('../lib/v2-handlers/payments');

const conn = new Pool({ connectionString: process.env.DATABASE_URL, ssl: false });
let ipn = 1;
async function call(fn, method, { body, query = {}, cookie = '' } = {}) {
  const addr = '10.88.' + Math.floor(ipn / 250) + '.' + (ipn++ % 250 + 1);
  const req = { method, body, query, headers: { host: 'localhost:8787', 'x-forwarded-for': addr, cookie }, socket: { remoteAddress: addr } };
  const out = { headers: {} };
  const res = { status(s) { out.status = s; return this; }, json(p) { out.payload = p; return this; }, setHeader(k, v) { out.headers[k] = v; } };
  await fn(req, res);
  if (out.headers['Set-Cookie']) out.cookie = out.headers['Set-Cookie'].split(';')[0];
  return out;
}
const phone = () => '9' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
async function signup(name = 'Seller') {
  const p = phone();
  const r = await call(auth, 'POST', { query: { action: 'signup' }, body: { name, phone: p, password: 'shop-password-1' } });
  assert.equal(r.status, 201, JSON.stringify(r.payload));
  return { phone: p, cookie: r.cookie };
}
const S = (u, action, body) => call(seller, body ? 'POST' : 'GET', { cookie: u.cookie, query: { action }, body });
const M = (u, action, body, query = {}) => call(manage, body ? 'POST' : 'GET', { cookie: u.cookie, query: { action, ...query }, body });
let n = 0;
const uniq = p => p + '-' + Date.now().toString(36) + '-' + (n++);
const shopBody = extra => ({
  name: 'Maa Tara Grocery', slug: uniq('maa-tara'), phone: phone(), address: 'Station road, Rampurhat',
  deliveryPincodes: '731224, 731225', minOrder: 200, deliveryFee: 30, freeDeliveryMin: 1000, deliveryNote: 'Delivers 5-8 pm', ...extra
});
const productBody = extra => ({ kind: 'grocery', name_en: uniq('Mustard oil'), unit: 'litre', pack_size: '1 L', price: 180, stock: 10, active: true, ...extra });
const buyer = { customerName: 'Buyer', phone: '9876500011', address: 'College road', pincode: '731224', deliverySlot: 'Evening', website: '' };

// The total the shopper saw, as the storefront sends it (partner shops require it).
async function quote(body) {
  const ids = body.items.map(i => String(i.productId));
  const rows = (await conn.query('SELECT p.id::text,p.price,s.is_house,s.delivery_fee,s.free_delivery_min FROM products p JOIN shops s ON s.id=p.shop_id WHERE p.id=ANY($1::bigint[])', [ids])).rows;
  if (!rows.length || rows.some(r => r.is_house)) return undefined;
  const sub = body.items.reduce((t, i) => t + Number(rows.find(r => r.id === String(i.productId)).price) * i.qty, 0);
  const free = Number(rows[0].free_delivery_min);
  return sub + (free > 0 && sub >= free ? 0 : Number(rows[0].delivery_fee));
}
const order = async body => call(orders, 'POST', { body: { expectedTotal: await quote(body), ...body } });

let boss;
async function approvedShop(extra) {
  const owner = await signup();
  const body = shopBody(extra);
  const reg = await S(owner, 'register', body);
  assert.equal(reg.status, 201, JSON.stringify(reg.payload));
  const me = await S(owner, 'me');
  const list = await M(boss, 'shops', undefined, { q: body.slug });
  const row = list.payload.shops.find(s => s.slug === body.slug);
  assert.equal((await M(boss, 'shop-status', { id: row.id, status: 'active' })).status, 200);
  return { owner, slug: body.slug, id: row.id, me };
}

test.before(async () => {
  boss = await signup('Platform Boss');
  await conn.query("UPDATE users SET role='admin' WHERE phone=$1", [boss.phone]);
  await conn.query("UPDATE settings SET value='false'::jsonb WHERE key='gatepass_required'");
});
test.after(() => conn.end());

test('Sokal Bela is shop #1 and existing records belong to it', async () => {
  const house = (await conn.query('SELECT slug,status,is_house FROM shops WHERE id=1')).rows[0];
  assert.deepEqual(house, { slug: 'sokal-bela', status: 'active', is_house: true });
  const stray = await conn.query('SELECT COUNT(*)::int AS n FROM products WHERE shop_id IS NULL');
  assert.equal(stray.rows[0].n, 0);
});

test('registration: sign-in required, one shop per seller, pending until approved', async () => {
  assert.equal((await call(seller, 'GET', { query: { action: 'me' } })).status, 401);
  const owner = await signup();
  const none = await S(owner, 'me');
  assert.equal(none.status, 200); assert.equal(none.payload.shop, null);
  assert.equal((await S(owner, 'register', shopBody({ deliveryPincodes: '12' }))).status, 400);
  assert.equal((await S(owner, 'register', shopBody({ slug: 'admin' }))).status, 400, 'reserved web names are refused');
  const body = shopBody();
  assert.equal((await S(owner, 'register', body)).status, 201);
  assert.equal((await S(owner, 'register', shopBody())).status, 409, 'one shop per account');
  const other = await signup();
  assert.equal((await S(other, 'register', shopBody({ slug: body.slug }))).status, 409, 'web names are unique');

  const me = await S(owner, 'me');
  assert.equal(me.payload.shop.status, 'pending');
  assert.equal(me.payload.shop.commissionPct, 0);
  // A pending shop can prepare its catalogue but is not public yet.
  assert.equal((await S(owner, 'product-create', productBody())).status, 200);
  assert.equal((await call(products, 'GET', { query: { shop: body.slug } })).status, 404);
  const dir = await call(shopsApi, 'GET', {});
  assert.ok(!dir.payload.shops.some(s => s.slug === body.slug));
});

test('approval publishes the shop, its products, and keeps the house storefront clean', async () => {
  const s = await approvedShop();
  const p = await S(s.owner, 'product-create', productBody({ kind: 'vegetable', name_en: uniq('Partner potato'), unit: 'kg', pack_size: '' }));
  assert.equal(p.status, 200, JSON.stringify(p.payload));
  const listed = await call(products, 'GET', { query: { shop: s.slug } });
  assert.equal(listed.status, 200);
  assert.ok(listed.payload.products.some(x => x.id === p.payload.id));
  // The existing storefront call (no shop) only ever returns Sokal Bela's own products.
  const house = await call(products, 'GET', { query: { kind: 'vegetable' } });
  assert.ok(!house.payload.products.some(x => x.id === p.payload.id));
  const dir = await call(shopsApi, 'GET', { query: { pincode: '731225' } });
  const entry = dir.payload.shops.find(x => x.slug === s.slug);
  assert.ok(entry); assert.equal(entry.deliveryFee, 30);
  assert.equal('commission_pct' in entry || 'commissionPct' in entry || 'owner_user_id' in entry, false, 'no private fields in public directory');
  const profile = await call(shopsApi, 'GET', { query: { slug: s.slug } });
  assert.equal(profile.payload.shop.name, 'Maa Tara Grocery');
  assert.equal((await call(shopsApi, 'GET', { query: { slug: 'sokal-bela' } })).status, 404);
});

test('checkout uses the shop delivery rules, records the platform fee, and refuses mixed baskets', async () => {
  const s = await approvedShop();
  assert.equal((await M(boss, 'shop-commission', { id: s.id, commissionPct: 60 })).status, 400);
  assert.equal((await M(boss, 'shop-commission', { id: s.id, commissionPct: 10 })).status, 200);
  const oil = (await S(s.owner, 'product-create', productBody({ price: 150, stock: 5 }))).payload.id;

  const small = await order({ ...buyer, items: [{ productId: oil, qty: 1 }] });
  assert.equal(small.status, 422); assert.equal(small.payload.code, 'MIN_ORDER', 'shop minimum is 200');
  const far = await order({ ...buyer, pincode: '700001', items: [{ productId: oil, qty: 2 }] });
  assert.equal(far.payload.code, 'OUTSIDE_DELIVERY_AREA');
  const online = await order({ ...buyer, paymentMethod: 'online', items: [{ productId: oil, qty: 2 }] });
  assert.equal(online.status, 409);

  const ok = await order({ ...buyer, items: [{ productId: oil, qty: 2 }] });
  assert.equal(ok.status, 201, JSON.stringify(ok.payload));
  assert.equal(ok.payload.deliveryFee, '30.00'); assert.equal(ok.payload.total, '330.00');
  assert.equal(ok.payload.shop.slug, s.slug);
  const row = (await conn.query('SELECT shop_id::text,commission_amount::text FROM orders WHERE order_no=$1', [ok.payload.orderNo])).rows[0];
  assert.deepEqual(row, { shop_id: s.id, commission_amount: '30.00' }, '10% of the 300 subtotal');

  const houseItem = (await conn.query("INSERT INTO products(name_en,name_bn,kind,category,unit,price,stock,active) VALUES($1,'x','vegetable','T','kg',400,10,true) RETURNING id::text", [uniq('House item')])).rows[0].id;
  const mixed = await order({ ...buyer, items: [{ productId: oil, qty: 1 }, { productId: houseItem, qty: 1 }] });
  assert.equal(mixed.status, 409); assert.equal(mixed.payload.code, 'MIXED_SHOPS');
  const house = await order({ ...buyer, items: [{ productId: houseItem, qty: 1 }] });
  assert.equal(house.status, 201, 'Sokal Bela checkout still works');
  assert.equal(house.payload.shop, undefined);
  assert.equal((await conn.query('SELECT shop_id::text,commission_amount::text FROM orders WHERE order_no=$1', [house.payload.orderNo])).rows[0].shop_id, '1');
});

test('a shop with no free-delivery amount always charges its delivery fee', async () => {
  const s = await approvedShop({ freeDeliveryMin: 0, minOrder: 0, deliveryFee: 25 });
  const p = (await S(s.owner, 'product-create', productBody({ price: 5000, stock: 3 }))).payload.id;
  const r = await order({ ...buyer, items: [{ productId: p, qty: 1 }] });
  assert.equal(r.status, 201, JSON.stringify(r.payload));
  assert.equal(r.payload.deliveryFee, '25.00');
});

test('sellers only see and change their own orders and products', async () => {
  const a = await approvedShop(), b = await approvedShop();
  const pa = (await S(a.owner, 'product-create', productBody({ price: 250, stock: 4 }))).payload.id;
  const placed = await order({ ...buyer, items: [{ productId: pa, qty: 1 }] });
  assert.equal(placed.status, 201);
  const mine = await S(a.owner, 'orders');
  const mineOrder = mine.payload.orders.find(o => o.order_no === placed.payload.orderNo);
  assert.ok(mineOrder);
  assert.equal((await S(b.owner, 'orders')).payload.orders.some(o => o.order_no === placed.payload.orderNo), false);
  assert.equal((await S(b.owner, 'order-status', { id: mineOrder.id, status: 'cancelled' })).status, 404);
  assert.equal((await S(b.owner, 'product-save', productBody({ id: pa }))).status, 404);
  assert.equal((await S(b.owner, 'products')).payload.products.some(p => p.id === pa), false);

  assert.equal((await conn.query('SELECT stock FROM products WHERE id=$1', [pa])).rows[0].stock, 3);
  assert.equal((await S(a.owner, 'order-status', { id: mineOrder.id, status: 'cancelled' })).status, 200);
  assert.equal((await conn.query('SELECT stock FROM products WHERE id=$1', [pa])).rows[0].stock, 4, 'stock returned once');
  assert.equal((await S(a.owner, 'order-status', { id: mineOrder.id, status: 'confirmed' })).status, 409);
  const ov = await S(a.owner, 'overview');
  assert.equal(ov.status, 200); assert.ok(ov.payload.kpis.live_products >= 1);
  // A seller cannot list cakes or newspapers, which follow Sokal Bela-only flows.
  assert.equal((await S(a.owner, 'product-create', productBody({ kind: 'cake' }))).status, 400);
  // The platform admin sees the partner order with its shop name.
  const adminView = await M(boss, 'orders', undefined, { shop: a.id });
  assert.equal(adminView.payload.orders[0].shop_name, 'Maa Tara Grocery');
});

test('suspension hides the shop and stops new orders; the seller can still finish open ones', async () => {
  const s = await approvedShop();
  const p = (await S(s.owner, 'product-create', productBody({ price: 300 }))).payload.id;
  const open = await order({ ...buyer, items: [{ productId: p, qty: 1 }] });
  const oid = (await S(s.owner, 'orders')).payload.orders[0].id;
  assert.equal(open.status, 201);
  assert.equal((await M(boss, 'shop-status', { id: s.id, status: 'suspended' })).status, 400, 'a reason is required');
  assert.equal((await M(boss, 'shop-status', { id: s.id, status: 'suspended', note: 'Customer complaints' })).status, 200);
  assert.equal((await call(products, 'GET', { query: { shop: s.slug } })).status, 404);
  const blocked = await order({ ...buyer, items: [{ productId: p, qty: 1 }] });
  assert.equal(blocked.payload.code, 'SHOP_UNAVAILABLE');
  assert.equal((await S(s.owner, 'product-create', productBody())).status, 409);
  assert.equal((await S(s.owner, 'order-status', { id: oid, status: 'delivered' })).status, 200);
  const me = await S(s.owner, 'me');
  assert.equal(me.payload.shop.statusNote, 'Customer complaints');
  // The house shop can never be suspended from the console.
  assert.equal((await M(boss, 'shop-status', { id: '1', status: 'suspended', note: 'x' })).status, 404);
  // Only admins reach shop management.
  assert.equal((await M(s.owner, 'shops')).status, 403);
});

test('a rejected application goes back to review when the seller edits it', async () => {
  const owner = await signup();
  const body = shopBody();
  await S(owner, 'register', body);
  const row = (await M(boss, 'shops', undefined, { q: body.slug })).payload.shops[0];
  assert.equal((await M(boss, 'shop-status', { id: row.id, status: 'rejected', note: 'Add your trade licence address' })).status, 200);
  assert.equal((await S(owner, 'product-create', productBody())).status, 409);
  assert.equal((await S(owner, 'profile', { ...body, address: 'Shop 4, Station road, Rampurhat' })).status, 200);
  assert.equal((await S(owner, 'me')).payload.shop.status, 'pending');
  const ov = await M(boss, 'overview');
  assert.ok(ov.payload.kpis.pending_shops >= 1);
});

test('Morning Pass only accepts Sokal Bela products', async () => {
  const s = await approvedShop();
  const milk = (await S(s.owner, 'product-create', productBody({ kind: 'dairy', unit: 'pack', price: 30 }))).payload.id;
  const u = await signup('Pass buyer');
  const r = await call(subs, 'POST', { cookie: u.cookie, body: { customerName: 'Asha', phone: u.phone, address: 'Main road Rampurhat', pincode: '731224', slot: '06:00-08:00', frequency: 'daily', startDate: bill.addDays(bill.istToday(), 1), items: [{ productId: milk, qty: 1 }], website: '' } });
  assert.equal(r.status, 409); assert.equal(r.payload.code, 'PRODUCT_UNAVAILABLE');
});

// ---------- workflow protection: partner activity never leaks into Sokal Bela's views ----------
const ownerConsole = require('../lib/v2-handlers/admin');
test('Sokal Bela dashboards, order queue and delivery run stay Sokal Bela-only', async () => {
  const before = (await M(boss, 'overview')).payload.kpis;
  const s = await approvedShop({ minOrder: 0 });
  const p = (await S(s.owner, 'product-create', productBody({ price: 999, stock: 2 }))).payload.id;
  const tomorrow = bill.addDays(bill.istToday(), 1);
  const placed = await order({ ...buyer, deliverySchedule: { type: 'dates', dates: [tomorrow] }, items: [{ productId: p, qty: 1 }] });
  assert.equal(placed.status, 201, JSON.stringify(placed.payload));
  // A low-stock partner product must not show as Sokal Bela low stock.
  const after = (await M(boss, 'overview')).payload;
  assert.equal(after.kpis.orders_today, before.orders_today, 'house orders today unchanged');
  assert.equal(after.kpis.sales_today, before.sales_today, 'house sales unchanged');
  assert.equal(after.kpis.open_orders, before.open_orders, 'house open queue unchanged');
  assert.equal(after.kpis.partner_orders_today, before.partner_orders_today + 1, 'partner order counted separately');
  assert.ok(!after.recentOrders.some(o => o.order_no === placed.payload.orderNo));
  assert.ok(!after.lowStock.some(x => x.id === p));
  // Default order queue is Sokal Bela's; partners appear only when asked for.
  const queue = (await M(boss, 'orders')).payload.orders;
  assert.ok(!queue.some(o => o.order_no === placed.payload.orderNo));
  assert.ok((await M(boss, 'orders', undefined, { shop: 'all' })).payload.orders.some(o => o.order_no === placed.payload.orderNo));
  assert.ok((await M(boss, 'orders', undefined, { shop: s.id })).payload.orders.some(o => o.order_no === placed.payload.orderNo));
  // The delivery run sheet only lists Sokal Bela's dated orders.
  const run = (await M(boss, 'deliveries')).payload;
  assert.ok(!JSON.stringify(run).includes(placed.payload.orderNo), 'partner order not on Sokal Bela delivery run');
  // Products tab defaults to Sokal Bela's catalogue.
  assert.ok(!(await M(boss, 'products', undefined, { kind: 'grocery' })).payload.products.some(x => x.id === p));
});

test('owner console (/neon-admin) only shows and edits Sokal Bela orders and products', async () => {
  // Sign in to the owner console exactly as the real login does.
  const crypto = require('node:crypto');
  const salt = crypto.randomBytes(16);
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  process.env.ADMIN_PASSWORD_HASH = 'scrypt:' + salt.toString('hex') + ':' + crypto.scryptSync('owner-pass', salt, 64).toString('hex');
  const ownerAuth = require('../lib/neon-admin-auth');
  let raw = ''; ownerAuth.setSession({ setHeader: (k, v) => { raw = v; } });
  const cookie = raw.split(';')[0];
  const O = (query, body) => call(ownerConsole, body ? 'POST' : 'GET', { cookie, query, body });
  const origin = (r) => r; // origin header added below for POSTs

  const s = await approvedShop({ minOrder: 0 });
  const p = (await S(s.owner, 'product-create', productBody({ price: 77, stock: 1 }))).payload.id;
  const placed = await order({ ...buyer, items: [{ productId: p, qty: 1 }] });
  assert.equal(placed.status, 201);
  const oid = (await conn.query('SELECT id::text FROM orders WHERE order_no=$1', [placed.payload.orderNo])).rows[0].id;

  const ord = await O({ view: 'orders' });
  assert.equal(ord.status, 200, JSON.stringify(ord.payload));
  assert.ok(!ord.payload.rows.some(o => o.order_no === placed.payload.orderNo), 'partner order hidden from owner console');
  assert.ok(!(await O({ view: 'products' })).payload.rows.some(x => x.id === p), 'partner product hidden from owner console');
  // Even with a guessed id, the owner console cannot change a partner's order or product.
  const post = async body => {
    const addr = '10.99.0.' + (ipn++ % 250 + 1);
    const req = { method: 'POST', body, query: {}, headers: { host: 'localhost:8787', origin: 'http://localhost:8787', 'content-type': 'application/json', cookie, 'x-forwarded-for': addr }, socket: { remoteAddress: addr } };
    const out = {}; const res = { status(x) { out.status = x; return this; }, json(x) { out.payload = x; return this; }, setHeader() {} };
    await ownerConsole(req, res); return out;
  };
  assert.equal((await post({ action: 'order-status', id: oid, status: 'cancelled' })).status, 404);
  assert.equal((await post({ action: 'product', id: p, price: 1, stock: 1, active: true })).status, 404);
  assert.equal((await conn.query('SELECT status FROM orders WHERE id=$1', [oid])).rows[0].status, 'new');
  void origin;
});

// ---------- super admin manages every shop ----------
test('super admin can edit any shop, manage its products and stock, and run its orders', async () => {
  const s = await approvedShop({ minOrder: 0 });
  // Edit the partner shop's details and delivery rules.
  const edit = await M(boss, 'shop-save', { id: s.id, ...shopBody({ name: 'Maa Tara Super Store', deliveryFee: 15, minOrder: 0 }) });
  assert.equal(edit.status, 200, JSON.stringify(edit.payload));
  assert.equal((await S(s.owner, 'me')).payload.shop.name, 'Maa Tara Super Store');
  assert.equal((await M(boss, 'shop-save', { id: '1', ...shopBody() })).status, 404, 'house rules stay in store settings');
  // Add a product into the partner shop, with the partner kind rules.
  assert.equal((await M(boss, 'product-create', { shopId: s.id, kind: 'cake', name_en: 'X', unit: 'piece', price: 10 })).status, 400);
  const add = await M(boss, 'product-create', { shopId: s.id, kind: 'grocery', name_en: uniq('Admin rice'), unit: 'kg', price: 60, stock: 5, active: true });
  assert.equal(add.status, 200, JSON.stringify(add.payload));
  const list = await M(boss, 'products', undefined, { shop: s.id });
  const rice = list.payload.products.find(x => x.name_en.startsWith('Admin rice'));
  assert.ok(rice); assert.equal(list.payload.summary.total, 1);
  assert.ok((await S(s.owner, 'products')).payload.products.some(x => x.id === rice.id), 'seller sees what admin added');
  // Adjust and edit the partner's stock.
  assert.equal((await M(boss, 'stock-adjust', { id: rice.id, delta: 10 })).payload.stock, 15);
  assert.equal((await M(boss, 'stock-adjust', { id: rice.id, delta: -50 })).status, 409);
  assert.equal((await M(boss, 'product-save', { id: rice.id, price: 65, stock: 8, active: true })).status, 200);
  // Run the partner's order.
  const placed = await order({ ...buyer, items: [{ productId: rice.id, qty: 2 }] });
  assert.equal(placed.status, 201, JSON.stringify(placed.payload));
  const o = (await M(boss, 'orders', undefined, { shop: s.id })).payload.orders[0];
  assert.equal((await M(boss, 'order-status', { id: o.id, status: 'cancelled' })).status, 200);
  assert.equal((await conn.query('SELECT stock FROM products WHERE id=$1', [rice.id])).rows[0].stock, 8, 'cancel returned stock');
  // Every super-admin change is audited.
  const logs = (await conn.query("SELECT detail FROM auth_logs WHERE event='admin_action' ORDER BY id DESC LIMIT 6")).rows.map(r => r.detail).join(' | ');
  assert.match(logs, /stock Admin rice/); assert.match(logs, /details updated/);
});

// ---------- shop owners manage their own inventory ----------
test('sellers restock, edit inline, filter inventory, and cannot touch other shops', async () => {
  const a = await approvedShop(), b = await approvedShop();
  const p = (await S(a.owner, 'product-create', productBody({ price: 50, stock: 3 }))).payload.id;
  await S(a.owner, 'product-create', productBody({ price: 20, stock: 0, active: false }));
  // Restock (+) and remove (-) atomically, never below zero.
  assert.equal((await S(a.owner, 'stock-adjust', { id: p, delta: 12 })).payload.stock, 15);
  assert.equal((await S(a.owner, 'stock-adjust', { id: p, delta: -5 })).payload.stock, 10);
  const tooMany = await S(a.owner, 'stock-adjust', { id: p, delta: -11 });
  assert.equal(tooMany.status, 409); assert.match(tooMany.payload.error, /Only 10 in stock/);
  assert.equal((await S(a.owner, 'stock-adjust', { id: p, delta: 1.5 })).status, 400);
  // Inline price/stock/on-sale edit.
  assert.equal((await S(a.owner, 'product-quick', { id: p, price: 55, stock: 4, active: true })).status, 200);
  assert.equal((await S(a.owner, 'product-quick', { id: p, price: 0, stock: 4, active: true })).status, 400);
  // Filters and summary.
  const inv = await S(a.owner, 'products');
  assert.deepEqual({ total: inv.payload.summary.total, live: inv.payload.summary.live, low: inv.payload.summary.low, out: inv.payload.summary.out },
    { total: 2, live: 1, low: 1, out: 1 });
  assert.equal(inv.payload.summary.stock_value, '220.00');
  const low = await call(seller, 'GET', { cookie: a.owner.cookie, query: { action: 'products', stock: 'low' } });
  assert.deepEqual(low.payload.products.map(x => x.id), [p]);
  const out = await call(seller, 'GET', { cookie: a.owner.cookie, query: { action: 'products', stock: 'out' } });
  assert.equal(out.payload.products.length, 1); assert.notEqual(out.payload.products[0].id, p);
  // Customers see the new price and stock immediately.
  const pub = (await call(products, 'GET', { query: { shop: a.slug } })).payload.products.find(x => x.id === p);
  assert.equal(pub.price, '55.00'); assert.equal(pub.stock, 4);
  // Another seller cannot change this inventory.
  assert.equal((await S(b.owner, 'stock-adjust', { id: p, delta: 5 })).status, 404);
  assert.equal((await S(b.owner, 'product-quick', { id: p, price: 1, stock: 1, active: true })).status, 404);
  // Nor Sokal Bela's own products.
  const house = (await conn.query('SELECT id::text FROM products WHERE shop_id=1 LIMIT 1')).rows[0].id;
  assert.equal((await S(a.owner, 'stock-adjust', { id: house, delta: 5 })).status, 404);
  // Selling reduces stock; the seller sees it.
  const placed = await order({ ...buyer, items: [{ productId: p, qty: 4 }] });
  assert.equal(placed.status, 201, JSON.stringify(placed.payload));
  assert.equal((await S(a.owner, 'products')).payload.products.find(x => x.id === p).stock, 0);
});

// ---------- hardening ----------
async function shopWithProduct(extra, product) {
  const s = await approvedShop(extra);
  const r = await S(s.owner, 'product-create', productBody(product));
  assert.equal(r.status, 200, JSON.stringify(r.payload));
  return { ...s, product: r.payload.id };
}

test('partner cash orders cannot be switched to online payment', async () => {
  const s = await shopWithProduct({ minOrder: 0 }, { price: 100 });
  const placed = await order({ ...buyer, items: [{ productId: s.product, qty: 1 }] });
  assert.equal(placed.status, 201, JSON.stringify(placed.payload));
  const pay = await call(payments, 'POST', { query: { action: 'order' }, body: { orderNo: placed.payload.orderNo, phone: buyer.phone } });
  assert.equal(pay.status, 409);
  assert.equal(pay.payload.code, 'PAYMENTS_DISABLED');
  const row = (await conn.query('SELECT payment_method,payment_status FROM orders WHERE order_no=$1', [placed.payload.orderNo])).rows[0];
  assert.deepEqual(row, { payment_method: 'cod', payment_status: 'unpaid' });
});

test('sellers can only move orders forward; a delivered order stays delivered', async () => {
  const s = await shopWithProduct({ minOrder: 0 }, { price: 100 });
  const placed = await order({ ...buyer, items: [{ productId: s.product, qty: 1 }] });
  const oid = (await conn.query('SELECT id::text FROM orders WHERE order_no=$1', [placed.payload.orderNo])).rows[0].id;
  assert.equal((await S(s.owner, 'order-status', { id: oid, status: 'out_for_delivery' })).status, 200, 'skipping ahead is fine');
  assert.equal((await S(s.owner, 'order-status', { id: oid, status: 'confirmed' })).status, 409, 'no going back');
  assert.equal((await S(s.owner, 'order-status', { id: oid, status: 'delivered' })).status, 200);
  const undo = await S(s.owner, 'order-status', { id: oid, status: 'cancelled' });
  assert.equal(undo.status, 409);
  const row = (await conn.query('SELECT status,commission_amount::text FROM orders WHERE id=$1', [oid])).rows[0];
  assert.equal(row.status, 'delivered');
  // The platform admin can still correct it.
  assert.equal((await M(boss, 'order-status', { id: oid, status: 'cancelled' })).status, 200);
});

test('checkout refuses a total the shopper did not see', async () => {
  const s = await shopWithProduct({ minOrder: 0, deliveryFee: 20, freeDeliveryMin: 0 }, { price: 50, stock: 20 });
  const items = [{ productId: s.product, qty: 1 }];
  assert.equal((await order({ ...buyer, items })).status, 201, 'helper sends the right total');
  const none = await call(orders, 'POST', { body: { ...buyer, items } });
  assert.equal(none.payload.code, 'PRICE_CHANGED');
  // Seller raises the price after the shopper loaded the page.
  const p = (await S(s.owner, 'products')).payload.products[0];
  await S(s.owner, 'product-quick', { id: p.id, price: 500, stock: p.stock, active: true });
  const stale = await call(orders, 'POST', { body: { ...buyer, items, expectedTotal: 70 } });
  assert.equal(stale.status, 409);
  assert.equal(stale.payload.code, 'PRICE_CHANGED');
});

test('delivery charges are capped and shop text is single-line', async () => {
  const owner = await signup();
  const big = await S(owner, 'register', shopBody({ deliveryFee: 5000 }));
  assert.equal(big.status, 400);
  const crlf = await S(owner, 'register', shopBody({ name: 'Bhanu\r\nBcc: x@evil.test' }));
  assert.equal(crlf.status, 201, JSON.stringify(crlf.payload));
  const name = (await S(owner, 'me')).payload.shop.name;
  assert.ok(!/[\r\n]/.test(name), name);
});

test('look-alike Sokal Bela names and web names are refused', async () => {
  for (const extra of [{ name: 'Sokal Bela Official' }, { name: 'S.o.k.a.l Store' }, { slug: 'sokal-bela-2' }, { slug: 'the-sokal-shop' }]) {
    const r = await S(await signup(), 'register', shopBody(extra));
    assert.equal(r.status, 400, JSON.stringify(extra));
  }
});

test('blocking a seller account suspends their shop and stops checkout', async () => {
  const s = await shopWithProduct({ minOrder: 0 }, { price: 100 });
  const uid = (await conn.query('SELECT owner_user_id::text AS id FROM shops WHERE id=$1', [s.id])).rows[0].id;
  assert.equal((await M(boss, 'user-status', { id: uid, status: 'blocked' })).status, 200);
  assert.equal((await conn.query('SELECT status FROM shops WHERE id=$1', [s.id])).rows[0].status, 'suspended');
  // Even if an admin re-approves the shop by mistake, a blocked owner cannot take orders.
  await conn.query("UPDATE shops SET status='active' WHERE id=$1", [s.id]);
  const r = await order({ ...buyer, items: [{ productId: s.product, qty: 1 }] });
  assert.equal(r.payload.code, 'SHOP_UNAVAILABLE');
});

test('live shops are suspended, not rejected', async () => {
  const s = await approvedShop();
  const r = await M(boss, 'shop-status', { id: s.id, status: 'rejected', note: 'no' });
  assert.equal(r.status, 409);
  assert.equal((await M(boss, 'shop-status', { id: s.id, status: 'suspended', note: 'Paused' })).status, 200);
});

test('odd filter values never crash the inventory list', async () => {
  const s = await approvedShop();
  for (const stock of ['constructor', '__proto__', 'toString', 'nope']) {
    const r = await call(seller, 'GET', { cookie: s.owner.cookie, query: { action: 'products', stock } });
    assert.equal(r.status, 200, stock);
  }
  const far = await call(seller, 'GET', { cookie: s.owner.cookie, query: { action: 'orders', offset: '999999999999' } });
  assert.equal(far.status, 200);
});

// ---------- WhatsApp alerts ----------
test('WhatsApp alert goes to the owner for every order and never breaks checkout', async () => {
  const wa = require('../lib/whatsapp');
  const s = await shopWithProduct({ minOrder: 0, phone: '9811122233' }, { price: 100 });
  const placed = await order({ ...buyer, items: [{ productId: s.product, qty: 1 }] });
  assert.equal(placed.status, 201, 'unconfigured WhatsApp does not affect checkout');
  const oid = (await conn.query('SELECT id::text FROM orders WHERE order_no=$1', [placed.payload.orderNo])).rows[0].id;
  assert.deepEqual(await wa.notify(oid), { sent: 0, reason: 'NOT_CONFIGURED' });

  Object.assign(process.env, { WHATSAPP_TOKEN: 't', WHATSAPP_PHONE_ID: '123', ADMIN_WHATSAPP: '9800099999' });
  try {
    const calls = [];
    const ok = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: true }; };
    assert.equal((await wa.notify(oid, ok)).sent, 1);
    assert.equal(calls[0].body.to, '919800099999', 'partner orders go to the owner, not the shop');
    process.env.WHATSAPP_NOTIFY_SHOPS = 'true'; calls.length = 0;
    assert.equal((await wa.notify(oid, ok)).sent, 2);
    assert.deepEqual(calls.map(x => x.body.to).sort(), ['919800099999', '919811122233']);
    delete process.env.WHATSAPP_NOTIFY_SHOPS;
    assert.match(calls[0].body.text.body, new RegExp(placed.payload.orderNo));
    const houseItem = (await conn.query("SELECT id::text FROM products WHERE shop_id=1 AND active AND stock>5 AND price>=100 ORDER BY price DESC LIMIT 1")).rows[0].id;
    const h = await order({ ...buyer, items: [{ productId: houseItem, qty: 1 }] });
    assert.equal(h.status, 201, JSON.stringify(h.payload));
    const hid = (await conn.query('SELECT id::text FROM orders WHERE order_no=$1', [h.payload.orderNo])).rows[0].id;
    calls.length = 0;
    await wa.notify(hid, ok);
    assert.equal(calls[0].body.to, '919800099999');
    // A failing provider reports a code and throws nothing.
    const down = async () => ({ ok: false, status: 401 });
    assert.deepEqual(await wa.notify(oid, down), { sent: 0, reason: 'WHATSAPP_HTTP_401' });
    // Template mode sends the approved template.
    process.env.WHATSAPP_TEMPLATE = 'new_order';
    calls.length = 0; await wa.notify(oid, ok);
    assert.equal(calls[0].body.template.name, 'new_order');
  } finally { for (const k of ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID', 'ADMIN_WHATSAPP', 'WHATSAPP_TEMPLATE']) delete process.env[k]; }
});
