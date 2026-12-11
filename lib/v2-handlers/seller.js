'use strict';
// Seller console API. Any signed-in customer can register one shop; it stays
// 'pending' until the platform admin approves it. Every query is scoped to the
// caller's own shop: a seller can never read or change another shop's data.
// GET  /api/v2/seller?action=me|overview|orders|products[&stock=all|low|out|off&q=]
// POST /api/v2/seller?action=register|profile|product-create|product-save|product-quick|stock-adjust|order-status|order-payment
const c = require('../neon-core');
const a = require('../auth-core');
const shops = require('../shops');
const orderState = require('../order-status');
const inventory = require('../inventory');

const UNITS = ['kg', 'g', 'piece', 'bunch', 'litre', 'ml', 'pack'];
const id = v => { if (!/^[1-9][0-9]{0,15}$/.test(String(v))) throw c.bad('Invalid id.'); return String(v); };
const paging = q => ({ limit: Math.min(100, Math.max(1, parseInt(q.limit, 10) || 50)), offset: Math.min(100000, Math.max(0, parseInt(q.offset, 10) || 0)) });
const stock = v => { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > 100000) throw c.bad('Stock must be a whole number from 0 to 100000.'); return n; };
function imageUrl(v) {
  const s = c.clean(v, 500);
  if (s && !/^https:\/\/[^\s]+$/i.test(s)) throw c.bad('Image URL must start with https://');
  return s;
}
async function audit(user, req, shop, detail) {
  await a.log(c.db(), { userId: user.id, phone: user.phone, event: 'seller_action', detail: shop.slug + ': ' + detail, req });
}
// What each shop state allows. Suspended shops can still finish open orders.
const CAN = {
  catalogue: s => s.status === 'pending' || s.status === 'active',
  profile: s => s.status !== 'suspended',
  orders: s => s.status === 'active' || s.status === 'suspended'
};
function need(shop, what) {
  if (!shop) throw c.bad('Register your shop first.', 'NO_SHOP', 404);
  if (!CAN[what](shop)) throw c.bad(shop.status === 'suspended'
    ? 'Your shop is suspended. Contact Sokal Bela support.' : 'This is not available while your shop is ' + shop.status + '.', 'SHOP_STATE', 409);
}
// Reading is allowed in every state, so a suspended shop still sees its history.
const has = shop => { if (!shop) throw c.bad('Register your shop first.', 'NO_SHOP', 404); return shop; };
// Sellers see their own record, including the admin's note and platform fee.
const sellerView = s => s && ({ ...shops.publicShop(s), status: s.status, statusNote: s.status_note, commissionPct: Number(s.commission_pct), createdAt: s.created_at, approvedAt: s.approved_at });

// ---------- reads ----------
const ORDER_SELECT = `o.id::text AS id,o.order_no,o.customer_name,o.phone,o.address,o.pincode,o.delivery_slot,o.notes,o.subtotal::text,o.delivery_fee::text,
  o.total::text,o.commission_amount::text AS commission_amount,o.status,o.payment_method,o.payment_status,o.created_at,o.delivery_date::text AS delivery_date,
  COALESCE((SELECT json_agg(json_build_object('name',i.name_snapshot,'qty',i.qty,'line_total',i.line_total::text) ORDER BY i.id) FROM order_items i WHERE i.order_id=o.id),'[]'::json) AS items`;
async function overview(db, shop) {
  const day = "(created_at AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date";
  const [k, recent, low] = await Promise.all([
    db.query(`SELECT
      (SELECT COUNT(*)::int FROM orders WHERE shop_id=$1 AND ${day}) AS orders_today,
      (SELECT COUNT(*)::int FROM orders WHERE shop_id=$1 AND status IN ('new','confirmed','out_for_delivery')) AS open_orders,
      (SELECT COUNT(*)::int FROM orders WHERE shop_id=$1 AND status='new') AS new_orders,
      (SELECT COALESCE(SUM(total),0)::text FROM orders WHERE shop_id=$1 AND status<>'cancelled' AND created_at > NOW()-INTERVAL '30 days') AS sales_30d,
      (SELECT COALESCE(SUM(commission_amount),0)::text FROM orders WHERE shop_id=$1 AND status='delivered' AND created_at > NOW()-INTERVAL '30 days') AS fees_30d,
      (SELECT COUNT(*)::int FROM products WHERE shop_id=$1 AND active) AS live_products`, [shop.id]),
    db.query(`SELECT ${ORDER_SELECT} FROM orders o WHERE o.shop_id=$1 ORDER BY o.created_at DESC LIMIT 6`, [shop.id]),
    db.query('SELECT id::text AS id,name_en,stock FROM products WHERE shop_id=$1 AND active AND stock<=5 ORDER BY stock,name_en LIMIT 10', [shop.id])
  ]);
  return { kpis: k.rows[0], recentOrders: recent.rows, lowStock: low.rows };
}
async function orderList(db, shop, q) {
  const { limit, offset } = paging(q);
  const args = [shop.id], where = ['o.shop_id=$1'];
  if (q.status) { if (!orderState.ORDER_STATUS.includes(q.status)) throw c.bad('Invalid status.'); args.push(q.status); where.push('o.status=$' + args.length); }
  const w = 'WHERE ' + where.join(' AND ');
  const total = (await db.query('SELECT COUNT(*)::int AS n FROM orders o ' + w, args)).rows[0].n;
  const rows = await db.query(`SELECT ${ORDER_SELECT} FROM orders o ${w} ORDER BY o.created_at DESC LIMIT ${limit} OFFSET ${offset}`, args);
  return { orders: rows.rows, total };
}
async function productList(db, shop, q = {}) {
  const filter = inventory.filter(q.stock);
  const search = '%' + c.clean(q.q, 60).replace(/[\\%_]/g, '\\$&') + '%';
  const rows = await db.query(
    "SELECT id::text AS id,name_en,name_bn,kind,category,unit,pack_size,price::text AS price,stock,emoji,image_url,active,updated_at FROM products " +
    "WHERE shop_id=$1 AND " + filter + " AND (name_en ILIKE $2 OR name_bn ILIKE $2 OR category ILIKE $2) ORDER BY kind,sort_order,name_en LIMIT 500",
    [shop.id, search]);
  return { products: rows.rows, summary: await inventory.summary(db, shop.id), kinds: shops.SELLER_KINDS, units: UNITS };
}

// ---------- writes ----------
async function register(req, user, shop) {
  if (shop) throw c.bad('You already have a shop: ' + shop.name + '.', 'CONFLICT', 409);
  const b = req.body, p = shops.profile(b), slug = shops.slug(b.slug || p.name);
  await c.enforceLimit(req, 'shop-register', 3, 60);
  try {
    await c.db().query(
      `INSERT INTO shops(slug,name,description,owner_user_id,phone,address,delivery_pincodes,min_order,delivery_fee,free_delivery_min,delivery_note)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [slug, p.name, p.description, user.id, p.phone, p.address, p.delivery_pincodes, p.min_order, p.delivery_fee, p.free_delivery_min, p.delivery_note]);
  } catch (e) {
    if (e.code === '23505') throw c.bad(/owner/.test(e.constraint || '') ? 'You already have a shop.' : 'That shop web name is taken. Please choose another.', 'CONFLICT', 409);
    throw e;
  }
  await audit(user, req, { slug }, 'registered');
}
async function profile(req, user, shop) {
  need(shop, 'profile');
  const p = shops.profile(req.body);
  // Editing a rejected application sends it back for review.
  await c.db().query(
    `UPDATE shops SET name=$2,description=$3,phone=$4,address=$5,delivery_pincodes=$6,min_order=$7,delivery_fee=$8,free_delivery_min=$9,delivery_note=$10,
      status=CASE WHEN status='rejected' THEN 'pending' ELSE status END,updated_at=NOW() WHERE id=$1`,
    [shop.id, p.name, p.description, p.phone, p.address, p.delivery_pincodes, p.min_order, p.delivery_fee, p.free_delivery_min, p.delivery_note]);
  await audit(user, req, shop, 'profile updated');
}
function productFields(b) {
  if (!shops.SELLER_KINDS.includes(b.kind)) throw c.bad('Choose a product type.');
  if (!UNITS.includes(b.unit)) throw c.bad('Choose a valid unit.');
  const price = Number(shops.amount(b.price, 'Price'));
  const active = b.active === true;
  if (active && price <= 0) throw c.bad('Set a price above 0 before putting a product on sale.');
  return {
    kind: b.kind, unit: b.unit, price: price.toFixed(2), stock: stock(b.stock ?? 0), active,
    name_en: c.required(shops.oneLine(b.name_en), 120, 'Product name'), name_bn: c.clean(shops.oneLine(b.name_bn), 120) || c.required(shops.oneLine(b.name_en), 120, 'Product name'),
    category: c.clean(shops.oneLine(b.category), 80) || 'Other', pack_size: c.clean(shops.oneLine(b.pack_size), 40), emoji: c.clean(b.emoji, 16) || '🛒', image_url: imageUrl(b.image_url)
  };
}
const MAX_PRODUCTS = 500;
async function productWrite(req, user, shop, create) {
  need(shop, 'catalogue');
  const f = productFields(req.body);
  if (create && (await c.db().query('SELECT COUNT(*)::int AS n FROM products WHERE shop_id=$1', [shop.id])).rows[0].n >= MAX_PRODUCTS)
    throw c.bad('A shop can list up to ' + MAX_PRODUCTS + ' products. Remove old ones first.', 'LIMIT', 409);
  const values = [shop.id, f.kind, f.name_en, f.name_bn, f.category, f.unit, f.pack_size, f.price, f.stock, f.emoji, f.image_url, f.active];
  let r;
  try {
    r = create
      ? await c.db().query('INSERT INTO products(shop_id,kind,name_en,name_bn,category,unit,pack_size,price,stock,emoji,image_url,active) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id::text', values)
      : await c.db().query('UPDATE products SET kind=$2,name_en=$3,name_bn=$4,category=$5,unit=$6,pack_size=$7,price=$8,stock=$9,emoji=$10,image_url=$11,active=$12,updated_at=NOW() WHERE shop_id=$1 AND id=$13 RETURNING id::text', [...values, id(req.body.id)]);
  } catch (e) {
    if (e.code === '23505') throw c.bad('You already list a product with this name and pack size.', 'CONFLICT', 409);
    throw e;
  }
  if (!r.rowCount) throw c.bad('Product not found.', 'NOT_FOUND', 404);
  await audit(user, req, shop, (create ? 'product created ' : 'product saved ') + f.name_en.slice(0, 60) + ' ₹' + f.price + ' stock ' + f.stock + (f.active ? ' ON' : ' OFF'));
  return { id: r.rows[0].id };
}
async function productQuick(req, user, shop) {
  need(shop, 'catalogue');
  const out = await inventory.quick(c.db(), req.body, shop.id);
  await audit(user, req, shop, 'inventory ' + out.name.slice(0, 60) + ' ₹' + out.price + ' stock ' + out.stock + (out.active ? ' ON' : ' OFF'));
}
async function stockAdjust(req, user, shop) {
  need(shop, 'catalogue');
  const out = await inventory.adjust(c.db(), req.body.id, req.body.delta, shop.id);
  await audit(user, req, shop, 'stock ' + out.name_en.slice(0, 60) + ' ' + (req.body.delta > 0 ? '+' : '') + req.body.delta + ' = ' + out.stock);
  return { stock: out.stock };
}
async function orderStatus(req, user, shop) {
  need(shop, 'orders');
  const orderId = id(req.body.id), status = String(req.body.status || '');
  const client = await c.db().connect();
  let orderNo;
  try {
    await client.query('BEGIN');
    orderNo = await orderState.setStatus(client, orderId, status, shop.id, { forwardOnly: true });
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  await audit(user, req, shop, 'order ' + orderNo + ' -> ' + status);
}
async function orderPayment(req, user, shop) {
  need(shop, 'orders');
  const orderId = id(req.body.id);
  if (!['paid', 'unpaid'].includes(req.body.paymentStatus)) throw c.bad('Invalid payment status.');
  const r = await c.db().query("UPDATE orders SET payment_status=$3 WHERE id=$1 AND shop_id=$2 AND payment_method='cod' RETURNING order_no", [orderId, shop.id, req.body.paymentStatus]);
  if (!r.rowCount) throw c.bad('Order not found.', 'NOT_FOUND', 404);
  await audit(user, req, shop, 'order ' + r.rows[0].order_no + ' payment ' + req.body.paymentStatus);
}

const READS = {
  me: async (db, shop, q, user) => ({ user: { name: user.name, phone: user.phone, email: user.email }, shop: sellerView(shop) }),
  overview: (db, shop) => overview(db, has(shop)),
  orders: (db, shop, q) => orderList(db, has(shop), q),
  products: (db, shop, q) => productList(db, has(shop), q)
};
const WRITES = {
  register, profile, 'product-create': (r, u, s) => productWrite(r, u, s, true), 'product-save': (r, u, s) => productWrite(r, u, s, false),
  'product-quick': productQuick, 'stock-adjust': stockAdjust,
  'order-status': orderStatus, 'order-payment': orderPayment
};

module.exports = async (req, res) => {
  try {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    const user = await a.requireUser(req, res); if (!user) return;
    const action = String(req.query?.action || 'me');
    const db = c.db();
    const shop = await shops.ownedBy(db, user.id);
    if (shop && shop.is_house) throw c.bad('Manage Sokal Bela from the admin console.', 'FORBIDDEN', 403);
    if (req.method === 'GET') {
      if (!c.allow(req, res, 'GET')) return;
      if (!Object.hasOwn(READS, action)) throw c.bad('Unknown action.', 'NOT_FOUND', 404);
      return c.respond(res, 200, { ok: true, ...(await READS[action](db, shop, req.query || {}, user)) });
    }
    if (!c.allow(req, res, 'POST')) return;
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) throw c.bad('Invalid JSON body.');
    if (!Object.hasOwn(WRITES, action)) throw c.bad('Unknown action.', 'NOT_FOUND', 404);
    // Generous for a busy shop, but stops scripted floods of writes.
    if (action !== 'register') await c.enforceLimit(req, 'seller-write', 300, 15);
    const out = await WRITES[action](req, user, shop);
    return c.respond(res, action === 'register' ? 201 : 200, { ok: true, ...(out || {}) });
  } catch (e) { return c.fail(res, e); }
};
