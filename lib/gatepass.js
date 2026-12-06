'use strict';
// Gatepass: the portal subscription that unlocks ordering when the owner
// switches the requirement on. Dates are IST 'YYYY-MM-DD'; expiry is inclusive.
const c = require('./neon-core');
const bill = require('./billing');

async function config(db) {
  const r = await db.query("SELECT key,value FROM settings WHERE key IN ('gatepass_required','gatepass_fee','gatepass_days')");
  const s = Object.fromEntries(r.rows.map(x => [x.key, x.value]));
  return { required: s.gatepass_required === true, fee: Number(s.gatepass_fee ?? 199), days: Number(s.gatepass_days ?? 30) };
}

async function status(db, userId, today = bill.istToday()) {
  const r = (await db.query(
    "SELECT COALESCE(bool_or(status='active' AND starts_on <= $2::date AND expires_on >= $2::date),FALSE) AS has," +
    "(MAX(expires_on) FILTER (WHERE status='active' AND expires_on >= $2::date))::text AS expires," +
    "(SELECT payment_status FROM gatepasses WHERE user_id=$1 ORDER BY id DESC LIMIT 1) AS payment " +
    "FROM gatepasses WHERE user_id=$1", [userId, today])).rows[0];
  return { hasGatepass: r.has, gatepassExpiryDate: r.has ? r.expires : null, paymentStatus: r.payment || 'none' };
}

// Throws unless this shopper may place a new order or Morning Pass.
async function assertAllowed(db, user) {
  const cfg = await config(db);
  if (!cfg.required) return;
  const text = 'A ₹' + cfg.fee + ' Gatepass is needed to order.';
  if (!user) throw c.bad(text + ' Please sign in and activate it.', 'GATEPASS_REQUIRED', 401);
  if (!(await status(db, user.id)).hasGatepass) throw c.bad(text + ' Activate it to continue.', 'GATEPASS_REQUIRED', 403);
}

// Activate a gatepass row. Must run inside a transaction. A renewal starts the
// day after the current pass ends, so no paid days are lost.
async function activate(client, gatepassId, paymentStatus) {
  const row = (await client.query('SELECT user_id,days FROM gatepasses WHERE id=$1', [gatepassId])).rows[0];
  await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [row.user_id]);
  const today = bill.istToday();
  const last = (await client.query(
    "SELECT MAX(expires_on)::text AS d FROM gatepasses WHERE user_id=$1 AND status='active' AND expires_on >= $2::date AND id<>$3",
    [row.user_id, today, gatepassId])).rows[0].d;
  const starts = last ? bill.addDays(last, 1) : today;
  const expires = bill.addDays(starts, row.days - 1);
  await client.query(
    "UPDATE gatepasses SET status='active',payment_status=$2,starts_on=$3,expires_on=$4,updated_at=NOW() WHERE id=$1",
    [gatepassId, paymentStatus, starts, expires]);
  return { starts, expires };
}
module.exports = { config, status, assertAllowed, activate };
