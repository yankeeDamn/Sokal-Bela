'use strict';
// Multi-vendor marketplace: shop records, validation and per-shop delivery rules.
// Shop #1 is Sokal Bela itself (the "house" shop) and keeps using the global
// settings table. Every other shop sets its own delivery area and charges.
const c = require('./neon-core');

const HOUSE_ID = '1';
const SHOP_STATES = Object.freeze(['pending', 'active', 'suspended', 'rejected']);
// Partner shops sell everyday goods. Cakes (gift-only flow) and newspapers
// (Morning Pass) stay with the house shop.
const SELLER_KINDS = Object.freeze(['vegetable', 'dairy', 'eggs', 'chicken', 'mutton', 'grocery', 'other']);
const RESERVED_SLUGS = new Set(['sokal-bela', 'sokalbela', 'admin', 'seller', 'sellers', 'shop', 'shops', 'api', 'neon-admin', 'support', 'help']);

const SHOP_FIELDS = `s.id::text AS id,s.slug,s.name,s.description,s.owner_user_id::text AS owner_user_id,s.phone,s.address,
  s.delivery_pincodes,s.min_order::text AS min_order,s.delivery_fee::text AS delivery_fee,s.free_delivery_min::text AS free_delivery_min,
  s.delivery_note,s.commission_pct::text AS commission_pct,s.status,s.status_note,s.is_house,s.created_at,s.approved_at`;

// Control characters (new lines, tabs) are never allowed in shop text: shop
// names go into email subjects and the admin console.
const oneLine = v => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ') : v;
const multiLine = v => typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ') : v;
// Partner shops may not pass themselves off as Sokal Bela.
const looksLikeHouse = v => /s\W*o\W*k\W*a\W*l/i.test(String(v || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, ''));
// Caps keep a shop from hiding its price in the delivery charge.
const LIMITS = Object.freeze({ deliveryFee: 300, minOrder: 5000, freeDeliveryMin: 20000 });

function slug(value) {
  const s = String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(s)) throw c.bad('Shop web name must be 3 to 40 letters, numbers or dashes.');
  if (RESERVED_SLUGS.has(s) || looksLikeHouse(s)) throw c.bad('That shop web name is reserved. Please choose another.');
  return s;
}
function amount(value, label, max = 100000) {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n < 0 || n > max) throw c.bad(label + ' must be between 0 and ' + max + '.');
  return (Math.round(n * 100) / 100).toFixed(2);
}
function pincodes(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(/[\s,]+/);
  const out = [...new Set(list.map(p => String(p).trim()).filter(Boolean))];
  if (out.length < 1) throw c.bad('Add at least one pincode you deliver to.');
  if (out.length > 50) throw c.bad('Up to 50 delivery pincodes.');
  for (const p of out) if (!/^[0-9]{6}$/.test(p)) throw c.bad('Pincode ' + p.slice(0, 10) + ' is not a valid six-digit pincode.');
  return out;
}
// Fields a seller controls. The slug is chosen once at registration.
function profile(b) {
  const name = c.required(oneLine(b.name), 80, 'Shop name');
  if (looksLikeHouse(name)) throw c.bad('Please use your own shop name. Names that look like Sokal Bela are reserved.');
  return {
    name,
    description: c.clean(multiLine(b.description), 500),
    phone: c.phone(b.phone),
    address: c.required(oneLine(b.address), 300, 'Shop address'),
    delivery_pincodes: pincodes(b.deliveryPincodes),
    min_order: amount(b.minOrder, 'Minimum order', LIMITS.minOrder),
    delivery_fee: amount(b.deliveryFee, 'Delivery fee', LIMITS.deliveryFee),
    free_delivery_min: amount(b.freeDeliveryMin, 'Free delivery amount', LIMITS.freeDeliveryMin),
    delivery_note: c.clean(oneLine(b.deliveryNote), 200)
  };
}

async function ownedBy(db, userId) {
  const r = await db.query(`SELECT ${SHOP_FIELDS} FROM shops s WHERE s.owner_user_id=$1`, [userId]);
  return r.rows[0] || null;
}
async function bySlug(db, value) {
  const r = await db.query(`SELECT ${SHOP_FIELDS} FROM shops s WHERE s.slug=$1`, [String(value || '').toLowerCase().slice(0, 40)]);
  return r.rows[0] || null;
}

// Delivery rules in the same shape as neon-core settings(), for checkout.
async function deliveryRules(client, shop) {
  if (shop.is_house) return c.settings(client);
  return {
    shopPhone: shop.phone,
    minOrder: Number(shop.min_order),
    // 0 means the shop never waives its delivery fee.
    freeDeliveryMin: Number(shop.free_delivery_min) > 0 ? Number(shop.free_delivery_min) : Infinity,
    deliveryPincodes: shop.delivery_pincodes || [],
    deliveryFee: Number(shop.delivery_fee)
  };
}
// Public projection: no owner id, commission or admin notes.
function publicShop(s) {
  return {
    slug: s.slug, name: s.name, description: s.description, phone: s.phone, address: s.address,
    deliveryPincodes: s.delivery_pincodes, minOrder: Number(s.min_order), deliveryFee: Number(s.delivery_fee),
    freeDeliveryMin: Number(s.free_delivery_min), deliveryNote: s.delivery_note
  };
}

module.exports = { LIMITS, oneLine, looksLikeHouse, HOUSE_ID, SHOP_STATES, SELLER_KINDS, SHOP_FIELDS, slug, amount, pincodes, profile, ownedBy, bySlug, deliveryRules, publicShop };
