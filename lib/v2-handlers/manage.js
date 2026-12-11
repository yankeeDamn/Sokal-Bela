'use strict';
// Staff console API (role-based). Every action requires a signed-in user with role='admin'.
// GET  /api/v2/manage?action=overview|orders|subscriptions|deliveries|products|users|gatepasses|logs|payments
// POST /api/v2/manage?action=order-status|order-payment|subscription-status|deliver|product-save|product-create|user-status
//      |gatepass-grant|gatepass-revoke|gatepass-settings
const c = require('../neon-core');
const a = require('../auth-core');
const resets = require('../password-reset');
const bill = require('../billing');
const gatepass = require('../gatepass');
const pay = require('../payments-core');
const { KINDS } = require('../catalog');
const shops = require('../shops');
const orderState = require('../order-status');
const inventory = require('../inventory');

const ORDER_STATUS = ['new', 'confirmed', 'out_for_delivery', 'delivered', 'cancelled'];
const SUB_STATUS = ['pending', 'active', 'paused', 'cancelled'];
const id = v => { if (!/^[1-9][0-9]{0,15}$/.test(String(v))) throw c.bad('Invalid id.'); return String(v); };
const paging = q => ({ limit: Math.min(100, Math.max(1, parseInt(q.limit, 10) || 50)), offset: Math.min(100000, Math.max(0, parseInt(q.offset, 10) || 0)) });
const like = v => '%' + c.clean(v, 60).replace(/[\\%_]/g, '\\$&') + '%';
async function audit(db, admin, req, detail) { await a.log(db, { userId: admin.id, phone: admin.phone, event: 'admin_action', detail, req }); }

// ---------- reads ----------
async function overview(db) {
  const day = "(created_at AT TIME ZONE 'Asia/Kolkata')::date";
  const today = bill.istToday();
  const [kpi, series, status, recent, events, low, pay] = await Promise.all([
    db.query(`SELECT
      (SELECT COUNT(*)::int FROM orders WHERE shop_id=1 AND ${day}=$1::date) AS orders_today,
      (SELECT COALESCE(SUM(total),0)::text FROM orders WHERE shop_id=1 AND ${day}=$1::date AND status<>'cancelled') AS sales_today,
      (SELECT COUNT(*)::int FROM orders WHERE shop_id=1 AND status IN ('new','confirmed','out_for_delivery')) AS open_orders,
      (SELECT COALESCE(SUM(total),0)::text FROM orders WHERE shop_id=1 AND created_at > NOW()-INTERVAL '30 days' AND status<>'cancelled') AS sales_30d,
      (SELECT COUNT(*)::int FROM orders WHERE shop_id=1 AND payment_method='online' AND payment_status='paid' AND created_at > NOW()-INTERVAL '30 days') AS online_paid_30d,
      (SELECT COUNT(*)::int FROM subscriptions WHERE status='active') AS active_passes,
      (SELECT COUNT(*)::int FROM subscriptions WHERE status='pending') AS pending_passes,
      (SELECT COUNT(*)::int FROM users WHERE role='customer') AS customers,
      (SELECT COUNT(*)::int FROM users WHERE role='customer' AND created_at > NOW()-INTERVAL '7 days') AS new_customers_7d,
      (SELECT COUNT(*)::int FROM auth_logs WHERE event='login_failed' AND created_at > NOW()-INTERVAL '24 hours') AS failed_logins_24h,
      (SELECT COUNT(*)::int FROM shops WHERE status='pending') AS pending_shops,
      (SELECT COUNT(*)::int FROM shops WHERE status='active' AND NOT is_house) AS active_shops,
      (SELECT COUNT(*)::int FROM orders WHERE shop_id<>1 AND ${day}=$1::date) AS partner_orders_today,
      (SELECT COALESCE(SUM(total),0)::text FROM orders WHERE shop_id<>1 AND created_at > NOW()-INTERVAL '30 days' AND status<>'cancelled') AS partner_sales_30d,
      (SELECT COALESCE(SUM(commission_amount),0)::text FROM orders WHERE shop_id<>1 AND status='delivered' AND created_at > NOW()-INTERVAL '30 days') AS platform_fees_30d`, [today]),
    db.query(`SELECT to_char(d,'YYYY-MM-DD') AS day,
      (SELECT COUNT(*)::int FROM orders o WHERE o.shop_id=1 AND (o.created_at AT TIME ZONE 'Asia/Kolkata')::date=d::date) AS orders,
      (SELECT COALESCE(SUM(o.total),0)::float FROM orders o WHERE o.shop_id=1 AND (o.created_at AT TIME ZONE 'Asia/Kolkata')::date=d::date AND o.status<>'cancelled') AS sales
      FROM generate_series($1::date-13,$1::date,'1 day') d ORDER BY d`, [today]),
    db.query('SELECT status,COUNT(*)::int AS n FROM orders WHERE shop_id=1 GROUP BY status'),
    db.query('SELECT order_no,customer_name,total::text AS total,status,payment_method,payment_status,created_at FROM orders WHERE shop_id=1 ORDER BY created_at DESC LIMIT 8'),
    db.query('SELECT l.event,l.phone,l.detail,l.created_at,u.name FROM auth_logs l LEFT JOIN users u ON u.id=l.user_id ORDER BY l.created_at DESC LIMIT 8'),
    db.query("SELECT id::text AS id,name_en,kind,stock FROM products WHERE shop_id=1 AND active AND kind<>'newspaper' AND stock<=5 ORDER BY stock,name_en LIMIT 10"),
    db.query("SELECT status,COUNT(*)::int AS n FROM payments WHERE created_at > NOW()-INTERVAL '30 days' GROUP BY status")
  ]);
  const due = await dueToday(db);
  return { kpis: { ...kpi.rows[0], due_today: due.length }, series: series.rows, statusBreakdown: status.rows,
    recentOrders: recent.rows, recentAuth: events.rows, lowStock: low.rows, payments30d: pay.rows };
}

const ORDER_SELECT = `o.id::text AS id,o.order_no,o.customer_name,o.phone,o.address,o.pincode,o.delivery_slot,o.notes,o.subtotal::text,o.delivery_fee::text,o.total::text,o.status,o.payment_method,o.payment_status,o.created_at,
  o.delivery_date::text AS delivery_date,o.delivery_schedule,o.is_surprise_gift,o.gift_details,
  o.shop_id::text AS shop_id,(SELECT sh.name FROM shops sh WHERE sh.id=o.shop_id) AS shop_name,o.commission_amount::text AS commission_amount,
  COALESCE((SELECT json_agg(json_build_object('name',i.name_snapshot,'qty',i.qty,'line_total',i.line_total::text) ORDER BY i.id) FROM order_items i WHERE i.order_id=o.id),'[]'::json) AS items`;
async function orderList(db, q) {
  const { limit, offset } = paging(q);
  const where = [], args = [];
  if (q.status) { if (!ORDER_STATUS.includes(q.status)) throw c.bad('Invalid status.'); args.push(q.status); where.push('o.status=$' + args.length); }
  if (q.payment) { if (!['unpaid', 'pending', 'paid', 'failed'].includes(q.payment)) throw c.bad('Invalid payment status.'); args.push(q.payment); where.push('o.payment_status=$' + args.length); }
  if (q.date) { if (!/^\d{4}-\d{2}-\d{2}$/.test(q.date) || !Number.isFinite(Date.parse(q.date))) throw c.bad('Invalid delivery date.'); args.push(q.date); where.push('o.delivery_date=$' + args.length + '::date'); }
  if (q.gift === '1') where.push('o.is_surprise_gift');
  // Your own queue by default, so staff never pick up a partner shop's order by mistake.
  if (q.shop !== 'all') { args.push(q.shop ? id(q.shop) : shops.HOUSE_ID); where.push('o.shop_id=$' + args.length); }
  if (q.q) { args.push(like(q.q)); where.push(`(o.order_no ILIKE $${args.length} OR o.phone ILIKE $${args.length} OR o.customer_name ILIKE $${args.length})`); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = (await db.query('SELECT COUNT(*)::int AS n FROM orders o ' + w, args)).rows[0].n;
  const rows = await db.query(`SELECT ${ORDER_SELECT} FROM orders o ${w} ORDER BY o.created_at DESC LIMIT ${limit} OFFSET ${offset}`, args);
  return { orders: rows.rows, total };
}
// Dated orders still to be delivered: overdue ones plus the next 14 days.
async function scheduledOrders(db) {
  const rows = await db.query(
    `SELECT ${ORDER_SELECT} FROM orders o WHERE o.shop_id=1 AND o.delivery_date IS NOT NULL AND o.delivery_date <= $1::date AND o.status NOT IN ('delivered','cancelled')
     ORDER BY o.delivery_date,o.delivery_slot,o.id LIMIT 200`, [bill.addDays(bill.istToday(), 14)]);
  return rows.rows;
}

const SUB_SELECT = `s.id::text AS id,s.sub_code,s.customer_name,s.phone,s.address,s.pincode,s.slot,s.frequency,s.status,s.start_date::text AS start_date,
  s.paused_until::text AS paused_until,s.paid_until::text AS paid_until,s.notes,s.created_at,s.weekdays::int[] AS weekdays,
  COALESCE((SELECT json_agg(json_build_object('name',p.name_en,'pack',p.pack_size,'kind',p.kind,'qty',si.qty,'price',p.price::text) ORDER BY si.id)
    FROM subscription_items si JOIN products p ON p.id=si.product_id WHERE si.subscription_id=s.id),'[]'::json) AS items`;
async function subscriptionList(db, q) {
  const { limit, offset } = paging(q);
  const args = [], where = [];
  if (q.status) { if (!SUB_STATUS.includes(q.status)) throw c.bad('Invalid status.'); args.push(q.status); where.push('s.status=$1'); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const rows = await db.query(`SELECT ${SUB_SELECT} FROM subscriptions s ${w} ORDER BY (s.status='pending') DESC,s.created_at DESC LIMIT ${limit} OFFSET ${offset}`, args);
  return { subscriptions: rows.rows };
}
async function dueToday(db) {
  const today = bill.istToday();
  const rows = await db.query(
    `SELECT ${SUB_SELECT},COALESCE(d.delivered,FALSE) AS delivered FROM subscriptions s
     LEFT JOIN subscription_deliveries d ON d.subscription_id=s.id AND d.delivery_date=$1::date
     WHERE s.status IN ('active','paused') AND s.start_date <= $1::date AND (s.paused_until IS NULL OR s.paused_until < $1::date)
     ORDER BY s.slot,s.customer_name`, [today]);
  return rows.rows.filter(s => bill.dueOn(s.frequency, s.start_date, today, s.weekdays)).map(s => {
    s.per_delivery = (s.items.reduce((t, i) => t + bill.cents(i.price) * i.qty, 0) / 100).toFixed(2);
    s.paid = Boolean(s.paid_until && s.paid_until >= today);
    return s;
  }).filter(s => s.status === 'active' || (s.paused_until && s.paused_until < today));
}
async function productList(db, q) {
  const kind = q.kind && (KINDS.includes(q.kind) || shops.SELLER_KINDS.includes(q.kind)) ? q.kind : null;
  // Defaults to Sokal Bela's own catalogue; ?shop=<id> shows a partner shop's.
  const shop = q.shop ? id(q.shop) : shops.HOUSE_ID;
  const stockFilter = inventory.filter(q.stock);
  const rows = await db.query(
    "SELECT id::text AS id,name_en,name_bn,kind,category,unit,pack_size,price::text AS price,stock,emoji,image_url,active,sort_order FROM products " +
    "WHERE shop_id=$2 AND ($1::text IS NULL OR kind=$1) AND " + stockFilter + " ORDER BY kind,sort_order,name_en LIMIT 500", [kind, shop]);
  return { products: rows.rows, summary: shop === shops.HOUSE_ID ? undefined : await inventory.summary(db, shop), kinds: shop === shops.HOUSE_ID ? KINDS : shops.SELLER_KINDS };
}
async function userList(db, q) {
  const { limit, offset } = paging(q);
  const args = [], w = q.q ? (args.push(like(q.q)), 'WHERE (u.phone ILIKE $1 OR u.name ILIKE $1)') : '';
  const rows = await db.query(
    `SELECT u.id::text AS id,u.phone,u.name,u.email,u.role,u.status,u.created_at,u.last_login_at,
      (SELECT COUNT(*)::int FROM orders o WHERE o.user_id=u.id) AS orders,
      (SELECT COUNT(*)::int FROM subscriptions s WHERE s.user_id=u.id AND s.status IN ('active','paused')) AS passes
     FROM users u ${w} ORDER BY u.created_at DESC LIMIT ${limit} OFFSET ${offset}`, args);
  return { users: rows.rows };
}
async function gatepassList(db, q) {
  const { limit, offset } = paging(q);
  const today = bill.istToday(), args = [today];
  const w = q.q ? (args.push(like(q.q)), 'AND (u.phone ILIKE $2 OR u.name ILIKE $2)') : '';
  const rows = await db.query(
    `SELECT u.id::text AS id,u.name,u.phone,
      COALESCE(bool_or(g.status='active' AND g.starts_on<=$1::date AND g.expires_on>=$1::date),FALSE) AS has_gatepass,
      (MAX(g.expires_on) FILTER (WHERE g.status='active'))::text AS expires_on,
      (array_agg(g.payment_status ORDER BY g.id DESC))[1] AS payment_status,
      (array_agg(g.status ORDER BY g.id DESC))[1] AS last_status,
      (array_agg(g.source ORDER BY g.id DESC))[1] AS source,
      COUNT(g.id)::int AS records
     FROM users u LEFT JOIN gatepasses g ON g.user_id=u.id WHERE u.status='active' ${w}
     GROUP BY u.id ORDER BY MAX(g.updated_at) DESC NULLS LAST,u.created_at DESC LIMIT ${limit} OFFSET ${offset}`, args);
  return { members: rows.rows, config: await gatepass.config(db), online: await pay.onlineEnabled(db), today };
}
async function logList(db, q) {
  const { limit, offset } = paging(q);
  const args = [], where = [];
  if (q.event) { args.push(c.clean(q.event, 24)); where.push('l.event=$' + args.length); }
  if (q.q) { args.push(like(q.q)); where.push('l.phone ILIKE $' + args.length); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const rows = await db.query(
    `SELECT l.id::text AS id,l.event,l.phone,l.detail,l.created_at,l.user_agent,substr(l.ip_hash,1,8) AS ip_ref,u.name
     FROM auth_logs l LEFT JOIN users u ON u.id=l.user_id ${w} ORDER BY l.created_at DESC LIMIT ${limit} OFFSET ${offset}`, args);
  return { logs: rows.rows };
}
async function paymentList(db, q) {
  const { limit, offset } = paging(q);
  const rows = await db.query(
    `SELECT p.id::text AS id,p.payment_ref,p.amount::text AS amount,p.status,p.cf_payment_id,p.created_at,p.paid_at,p.covers_until::text AS covers_until,
      o.order_no,s.sub_code,COALESCE(o.customer_name,s.customer_name,u.name) AS customer,p.gatepass_id::text AS gatepass_id
     FROM payments p LEFT JOIN orders o ON o.id=p.order_id LEFT JOIN subscriptions s ON s.id=p.subscription_id LEFT JOIN users u ON u.id=p.user_id
     ORDER BY p.created_at DESC LIMIT ${limit} OFFSET ${offset}`);
  return { payments: rows.rows };
}

// Partner shops with 30-day activity and platform fees.
async function shopList(db, q) {
  const args = [], where = [];
  if (q.status) { if (!shops.SHOP_STATES.includes(q.status)) throw c.bad('Invalid status.'); args.push(q.status); where.push('s.status=$' + args.length); }
  if (q.q) { args.push(like(q.q)); where.push(`(s.name ILIKE $${args.length} OR s.slug ILIKE $${args.length} OR s.phone ILIKE $${args.length})`); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const rows = await db.query(
    `SELECT ${shops.SHOP_FIELDS},u.name AS owner_name,u.phone AS owner_phone,u.email AS owner_email,
      (SELECT COUNT(*)::int FROM products p WHERE p.shop_id=s.id) AS products,
      (SELECT COUNT(*)::int FROM products p WHERE p.shop_id=s.id AND p.active) AS live_products,
      (SELECT COUNT(*)::int FROM orders o WHERE o.shop_id=s.id AND o.created_at > NOW()-INTERVAL '30 days') AS orders_30d,
      (SELECT COALESCE(SUM(o.total),0)::text FROM orders o WHERE o.shop_id=s.id AND o.status<>'cancelled' AND o.created_at > NOW()-INTERVAL '30 days') AS sales_30d,
      (SELECT COALESCE(SUM(o.commission_amount),0)::text FROM orders o WHERE o.shop_id=s.id AND o.status='delivered' AND o.created_at > NOW()-INTERVAL '30 days') AS commission_30d
     FROM shops s LEFT JOIN users u ON u.id=s.owner_user_id ${w}
     ORDER BY s.is_house DESC,(s.status='pending') DESC,s.created_at DESC LIMIT 300`, args);
  return { shops: rows.rows };
}

// ---------- writes ----------
async function tx(fn) {
  const client = await c.db().connect();
  try { await client.query('BEGIN'); const out = await fn(client); await client.query('COMMIT'); return out; }
  catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
  finally { client.release(); }
}
async function orderStatus(b, admin, req) {
  const orderId = id(b.id);
  if (!ORDER_STATUS.includes(b.status)) throw c.bad('Invalid status.');
  const out = await tx(client => orderState.setStatus(client, orderId, b.status));
  await audit(c.db(), admin, req, 'order ' + out + ' -> ' + b.status);
}
async function orderPayment(b, admin, req) {
  const orderId = id(b.id);
  if (!['paid', 'unpaid'].includes(b.paymentStatus)) throw c.bad('Invalid payment status.');
  const r = await c.db().query(
    "UPDATE orders SET payment_status=$2 WHERE id=$1 AND payment_method='cod' RETURNING order_no", [orderId, b.paymentStatus]);
  if (!r.rowCount) throw c.bad('Only cash-on-delivery orders can be marked manually. Online payments are set by Cashfree.', 'CONFLICT', 409);
  await audit(c.db(), admin, req, 'order ' + r.rows[0].order_no + ' payment ' + b.paymentStatus);
}
async function subscriptionStatus(b, admin, req) {
  const subId = id(b.id);
  if (!SUB_STATUS.includes(b.status)) throw c.bad('Invalid status.');
  let until = null;
  if (b.status === 'paused') {
    until = String(b.pausedUntil || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) throw c.bad('Choose a date to pause until.');
  }
  const r = await c.db().query(
    "UPDATE subscriptions SET status=$2,paused_until=$3::date WHERE id=$1 AND status<>'cancelled' RETURNING sub_code", [subId, b.status, until]);
  if (!r.rowCount) throw c.bad('Pass not found or already cancelled.', 'CONFLICT', 409);
  await audit(c.db(), admin, req, 'pass ' + r.rows[0].sub_code + ' -> ' + b.status);
}
async function deliver(b, admin, req) {
  const subId = id(b.id), today = bill.istToday();
  const done = b.delivered !== false;
  const items = (await c.db().query(
    "SELECT p.price::text AS price,si.qty FROM subscription_items si JOIN products p ON p.id=si.product_id WHERE si.subscription_id=$1", [subId])).rows;
  const amount = (items.reduce((t, i) => t + bill.cents(i.price) * i.qty, 0) / 100).toFixed(2);
  await c.db().query(
    "INSERT INTO subscription_deliveries(subscription_id,delivery_date,delivered,amount) VALUES($1,$2::date,$3,$4) " +
    "ON CONFLICT (subscription_id,delivery_date) DO UPDATE SET delivered=EXCLUDED.delivered,amount=EXCLUDED.amount", [subId, today, done, amount]);
  await audit(c.db(), admin, req, 'pass #' + subId + (done ? ' delivered ' : ' un-delivered ') + today);
}
function money(v, label) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100000) throw c.bad(label + ' must be between 0 and 100000.');
  return Math.round(n * 100) / 100;
}
function stock(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 100000) throw c.bad('Stock must be a whole number from 0 to 100000.');
  return n;
}
function imageUrl(v) {
  const s = c.clean(v, 500);
  if (s && !/^https:\/\/[^\s]+$/i.test(s)) throw c.bad('Image URL must start with https://');
  return s;
}
const UNITS = ['kg', 'g', 'piece', 'bunch', 'litre', 'ml', 'pack'];
// Price, stock and availability are required; descriptive fields change only when sent.
async function productSave(b, admin, req) {
  const pid = id(b.id), price = money(b.price, 'Price'), st = stock(b.stock), active = b.active === true;
  if (active && price <= 0) throw c.bad('Set a price above 0 before activating a product.');
  const opt = (v, fn) => v === undefined ? null : fn(v);
  if (b.unit !== undefined && !UNITS.includes(b.unit)) throw c.bad('Choose a valid unit.');
  let r;
  try {
    r = await c.db().query(
      "UPDATE products SET price=$2,stock=$3,active=$4,image_url=COALESCE($5,image_url),name_en=COALESCE($6,name_en),name_bn=COALESCE($7,name_bn)," +
      "category=COALESCE($8,category),unit=COALESCE($9,unit),pack_size=COALESCE($10,pack_size),emoji=COALESCE($11,emoji),updated_at=NOW() WHERE id=$1 RETURNING name_en,pack_size",
      [pid, price, st, active, opt(b.imageUrl, imageUrl),
        opt(b.name_en, v => c.required(v, 120, 'English name')), opt(b.name_bn, v => c.required(v, 120, 'Bengali name')),
        opt(b.category, v => c.clean(v, 80) || 'Other'), b.unit ?? null, opt(b.pack_size, v => c.clean(v, 40)), opt(b.emoji, v => c.clean(v, 16) || '🛒')]);
  } catch (e) {
    if (e.code === '23505') throw c.bad('A product with this name and pack size already exists.', 'CONFLICT', 409);
    throw e;
  }
  if (!r.rowCount) throw c.bad('Product not found.', 'NOT_FOUND', 404);
  await audit(c.db(), admin, req, 'product ' + r.rows[0].name_en + ' price ' + price + ' stock ' + st + (active ? ' ON' : ' OFF'));
}
async function productCreate(b, admin, req) {
  const shopId = b.shopId ? id(b.shopId) : shops.HOUSE_ID;
  if (!(shopId === shops.HOUSE_ID ? KINDS : shops.SELLER_KINDS).includes(b.kind)) throw c.bad('Choose a product type.');
  if (!UNITS.includes(b.unit)) throw c.bad('Choose a valid unit.');
  const price = money(b.price, 'Price'), st = stock(b.stock ?? 0);
  try {
    await c.db().query(
      "INSERT INTO products(kind,name_en,name_bn,category,unit,pack_size,price,stock,emoji,image_url,active,shop_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
      [b.kind, c.required(b.name_en, 120, 'English name'), c.required(b.name_bn || b.name_en, 120, 'Bengali name'),
        c.clean(b.category, 80) || 'Other', b.unit, c.clean(b.pack_size, 40), price, st,
        c.clean(b.emoji, 16) || '🛒', imageUrl(b.image_url), b.active === true && price > 0, shopId]);
  } catch (e) {
    if (e.code === '23505') throw c.bad('A product with this name and pack size already exists.', 'CONFLICT', 409);
    throw e;
  }
  await audit(c.db(), admin, req, 'product created ' + c.clean(b.name_en, 60) + (shopId === shops.HOUSE_ID ? '' : ' in shop #' + shopId));
}
async function userStatus(b, admin, req) {
  const uid = id(b.id);
  if (!['active', 'blocked'].includes(b.status)) throw c.bad('Invalid status.');
  if (uid === admin.id) throw c.bad('You cannot block your own account.', 'CONFLICT', 409);
  const out = await tx(async client => {
    const r = await client.query("UPDATE users SET status=$2 WHERE id=$1 AND role='customer' RETURNING phone", [uid, b.status]);
    if (!r.rowCount) throw c.bad('Customer not found.', 'NOT_FOUND', 404);
    if (b.status === 'blocked') {
      await client.query('DELETE FROM user_sessions WHERE user_id=$1', [uid]);
      await client.query("UPDATE shops SET status='suspended',status_note='Owner account blocked by Sokal Bela.',updated_at=NOW() WHERE owner_user_id=$1 AND NOT is_house AND status IN ('pending','active')", [uid]);
    }
    return r.rows[0].phone;
  });
  await audit(c.db(), admin, req, 'user ' + out + ' -> ' + b.status);
}

// Issues a one-time reset link for a customer who has no email on file. The admin
// sends it to them (for example by WhatsApp). Returns the token to the admin once.
async function resetLink(b, admin, req) {
  const uid = id(b.id);
  const r = await c.db().query("SELECT id::text AS id,phone,name FROM users WHERE id=$1 AND role='customer' AND status='active'", [uid]);
  if (!r.rowCount) throw c.bad('Active customer not found. Admin accounts reset their own password from the sign-in page.', 'NOT_FOUND', 404);
  const out = await resets.issue(c.db(), { userId: uid, source: 'admin', createdBy: admin.id });
  await audit(c.db(), admin, req, 'reset link issued for ' + r.rows[0].phone);
  return { token: out.token, minutes: out.minutes, phone: r.rows[0].phone, name: r.rows[0].name };
}

async function gatepassGrant(b, admin, req) {
  const uid = id(b.userId);
  if (!['paid', 'waived'].includes(b.payment)) throw c.bad('Say whether the fee was paid or waived.');
  const out = await tx(async client => {
    const u = (await client.query('SELECT phone FROM users WHERE id=$1', [uid])).rows[0];
    if (!u) throw c.bad('Customer not found.', 'NOT_FOUND', 404);
    const cfg = await gatepass.config(client);
    const row = (await client.query("INSERT INTO gatepasses(user_id,source,amount,days) VALUES($1,'admin',$2,$3) RETURNING id",
      [uid, b.payment === 'paid' ? cfg.fee : 0, cfg.days])).rows[0];
    return { phone: u.phone, ...(await gatepass.activate(client, row.id, b.payment)) };
  });
  await audit(c.db(), admin, req, 'gatepass ' + out.phone + ' ' + b.payment + ' until ' + out.expires);
}
async function gatepassRevoke(b, admin, req) {
  const uid = id(b.userId);
  const r = await c.db().query(
    "UPDATE gatepasses SET status='revoked',updated_at=NOW() WHERE user_id=$1 AND status='active' AND expires_on >= $2::date", [uid, bill.istToday()]);
  if (!r.rowCount) throw c.bad('This customer has no active Gatepass.', 'CONFLICT', 409);
  await audit(c.db(), admin, req, 'gatepass revoked for user #' + uid);
}
async function gatepassSettings(b, admin, req) {
  const fee = Number(b.fee), days = Number(b.days);
  if (typeof b.required !== 'boolean') throw c.bad('Choose whether a Gatepass is required.');
  if (!Number.isInteger(fee) || fee < 1 || fee > 100000) throw c.bad('Fee must be a whole number from 1 to 100000.');
  if (!Number.isInteger(days) || days < 1 || days > 366) throw c.bad('Validity must be 1 to 366 days.');
  await tx(async client => {
    for (const [key, value] of [['gatepass_required', b.required], ['gatepass_fee', fee], ['gatepass_days', days]])
      await client.query('INSERT INTO settings(key,value) VALUES($1,$2::jsonb) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value', [key, JSON.stringify(value)]);
  });
  await audit(c.db(), admin, req, 'gatepass ' + (b.required ? 'required' : 'not required') + ' fee ' + fee + ' days ' + days);
}

async function shopStatus(b, admin, req) {
  const sid = id(b.id);
  if (!shops.SHOP_STATES.includes(b.status) || b.status === 'pending') throw c.bad('Choose approve, suspend or reject.');
  const note = c.clean(b.note, 300);
  if (b.status !== 'active' && !note) throw c.bad('Add a short reason the shop owner will see.');
  const r = await c.db().query(
    "UPDATE shops SET status=$2::text,status_note=$3,approved_at=CASE WHEN $2::text='active' THEN COALESCE(approved_at,NOW()) ELSE approved_at END,updated_at=NOW() " +
    "WHERE id=$1 AND NOT is_house AND ($2::text<>'rejected' OR status IN ('pending','rejected')) RETURNING slug", [sid, b.status, b.status === 'active' ? '' : note]);
  if (!r.rowCount) {
    if (b.status === 'rejected' && (await c.db().query('SELECT 1 FROM shops WHERE id=$1 AND NOT is_house', [sid])).rowCount)
      throw c.bad('Only a new application can be rejected. Suspend a live shop instead.', 'CONFLICT', 409);
    throw c.bad('Shop not found.', 'NOT_FOUND', 404);
  }
  await audit(c.db(), admin, req, 'shop ' + r.rows[0].slug + ' -> ' + b.status);
}
async function shopCommission(b, admin, req) {
  const sid = id(b.id), pct = Number(b.commissionPct);
  if (!Number.isFinite(pct) || pct < 0 || pct > 50) throw c.bad('Platform fee must be 0 to 50 percent.');
  const r = await c.db().query("UPDATE shops SET commission_pct=$2,updated_at=NOW() WHERE id=$1 AND NOT is_house RETURNING slug", [sid, pct.toFixed(2)]);
  if (!r.rowCount) throw c.bad('Shop not found.', 'NOT_FOUND', 404);
  await audit(c.db(), admin, req, 'shop ' + r.rows[0].slug + ' fee ' + pct.toFixed(2) + '%');
}

// The super admin can correct any partner shop's details and delivery settings.
async function shopSave(b, admin, req) {
  const sid = id(b.id), p = shops.profile(b);
  const r = await c.db().query(
    `UPDATE shops SET name=$2,description=$3,phone=$4,address=$5,delivery_pincodes=$6,min_order=$7,delivery_fee=$8,free_delivery_min=$9,delivery_note=$10,updated_at=NOW()
     WHERE id=$1 AND NOT is_house RETURNING slug`,
    [sid, p.name, p.description, p.phone, p.address, p.delivery_pincodes, p.min_order, p.delivery_fee, p.free_delivery_min, p.delivery_note]);
  if (!r.rowCount) throw c.bad('Shop not found. Edit Sokal Bela\'s own delivery rules in store settings.', 'NOT_FOUND', 404);
  await audit(c.db(), admin, req, 'shop ' + r.rows[0].slug + ' details updated');
}
async function stockAdjust(b, admin, req) {
  const out = await inventory.adjust(c.db(), b.id, b.delta, null);
  await audit(c.db(), admin, req, 'stock ' + out.name_en.slice(0, 60) + ' ' + (b.delta > 0 ? '+' : '') + b.delta + ' = ' + out.stock);
  return { stock: out.stock };
}

const READS = {
  overview: (db) => overview(db), orders: orderList, subscriptions: subscriptionList, deliveries: async db => ({ deliveries: await dueToday(db), scheduled: await scheduledOrders(db), date: bill.istToday() }),
  gatepasses: gatepassList,
  products: productList, users: userList, logs: logList, payments: paymentList, shops: shopList
};
const WRITES = {
  'order-status': orderStatus, 'order-payment': orderPayment, 'subscription-status': subscriptionStatus,
  'gatepass-grant': gatepassGrant, 'gatepass-revoke': gatepassRevoke, 'gatepass-settings': gatepassSettings,
  deliver, 'shop-status': shopStatus, 'shop-commission': shopCommission, 'shop-save': shopSave, 'stock-adjust': stockAdjust, 'product-save': productSave, 'product-create': productCreate, 'user-status': userStatus, 'reset-link': resetLink
};

module.exports = async (req, res) => {
  try {
    const admin = await a.requireAdmin(req, res); if (!admin) return;
    const action = String(req.query?.action || 'overview');
    if (req.method === 'GET') {
      if (!c.allow(req, res, 'GET')) return;
      if (!Object.hasOwn(READS, action)) throw c.bad('Unknown action.', 'NOT_FOUND', 404);
      return c.respond(res, 200, { ok: true, ...(await READS[action](c.db(), req.query || {})) });
    }
    if (!c.allow(req, res, 'POST')) return;
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) throw c.bad('Invalid JSON body.');
    if (!Object.hasOwn(WRITES, action)) throw c.bad('Unknown action.', 'NOT_FOUND', 404);
    const extra = await WRITES[action](req.body, admin, req);
    return c.respond(res, 200, { ok: true, ...(action === 'reset-link' || action === 'stock-adjust' ? extra : {}) });
  } catch (e) { return c.fail(res, e); }
};
