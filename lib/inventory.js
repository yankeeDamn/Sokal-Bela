'use strict';
// Stock and price changes shared by the platform admin and shop sellers.
// Pass shopId to restrict a change to one shop's products; null means any shop
// (platform admin only). Every update is a single atomic statement, so two
// people restocking at once can never lose a change or push stock below zero.
const c = require('./neon-core');
const MAX_STOCK = 100000;
const pid = v => { if (!/^[1-9][0-9]{0,15}$/.test(String(v))) throw c.bad('Invalid id.'); return String(v); };

// Add (positive) or remove (negative) units, e.g. +20 after a delivery from the wholesaler.
async function adjust(db, productId, delta, shopId = null) {
  const id = pid(productId), d = Number(delta);
  if (!Number.isInteger(d) || d === 0 || Math.abs(d) > MAX_STOCK) throw c.bad('Enter a whole number of units to add or remove.');
  const r = await db.query(
    'UPDATE products SET stock=stock+$2,updated_at=NOW() WHERE id=$1 AND ($3::bigint IS NULL OR shop_id=$3) AND stock+$2 BETWEEN 0 AND $4 RETURNING name_en,stock',
    [id, d, shopId, MAX_STOCK]);
  if (r.rowCount) return r.rows[0];
  const exists = await db.query('SELECT stock FROM products WHERE id=$1 AND ($2::bigint IS NULL OR shop_id=$2)', [id, shopId]);
  if (!exists.rowCount) throw c.bad('Product not found.', 'NOT_FOUND', 404);
  throw c.bad(d < 0 ? 'Only ' + exists.rows[0].stock + ' in stock. You cannot remove more than that.' : 'Stock cannot go above ' + MAX_STOCK + '.', 'CONFLICT', 409);
}

// Inline edit of the three fields a shop changes daily: price, stock, on sale.
async function quick(db, b, shopId = null) {
  const id = pid(b.id), price = Number(b.price), stock = Number(b.stock), active = b.active === true;
  if (!Number.isFinite(price) || price < 0 || price > 100000) throw c.bad('Price must be between 0 and 100000.');
  if (!Number.isInteger(stock) || stock < 0 || stock > MAX_STOCK) throw c.bad('Stock must be a whole number from 0 to ' + MAX_STOCK + '.');
  if (active && price <= 0) throw c.bad('Set a price above 0 before putting a product on sale.');
  const r = await db.query(
    'UPDATE products SET price=$2,stock=$3,active=$4,updated_at=NOW() WHERE id=$1 AND ($5::bigint IS NULL OR shop_id=$5) RETURNING name_en',
    [id, (Math.round(price * 100) / 100).toFixed(2), stock, active, shopId]);
  if (!r.rowCount) throw c.bad('Product not found.', 'NOT_FOUND', 404);
  return { name: r.rows[0].name_en, price, stock, active };
}

// Inventory filters used by both consoles.
const FILTERS = Object.freeze({ all: 'TRUE', low: 'active AND stock BETWEEN 1 AND 5', out: 'stock=0', off: 'NOT active' });
const filter = v => (typeof v === 'string' && Object.hasOwn(FILTERS, v)) ? FILTERS[v] : 'TRUE';
async function summary(db, shopId) {
  const r = await db.query(`SELECT COUNT(*)::int AS total,COUNT(*) FILTER (WHERE active)::int AS live,
    COUNT(*) FILTER (WHERE active AND stock BETWEEN 1 AND 5)::int AS low,COUNT(*) FILTER (WHERE stock=0)::int AS out,
    COUNT(*) FILTER (WHERE NOT active)::int AS off,COALESCE(SUM(price*stock) FILTER (WHERE active),0)::text AS stock_value
    FROM products WHERE shop_id=$1`, [shopId]);
  return r.rows[0];
}
module.exports = { MAX_STOCK, adjust, quick, FILTERS, filter, summary };
