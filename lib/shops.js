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

function slug(value) {
  const s = String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(s)) throw c.bad('Shop web name must be 3 to 40 letters, numbers or dashes.');
  if (RESERVED_SLUGS.has(s)) throw c.bad('That shop web name is reserved. Please choose another.');
  return s;
}
function amount(value, label) {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || n < 0 || n > 100000) throw c.bad(label + ' must be between 0 and 100000.');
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
  return {
    name: c.required(b.name, 80, 'Shop name'),
    description: c.clean(b.description, 500),
    phone: c.phone(b.phone),
    address: c.required(b.address, 300, 'Shop address'),
    delivery_pincodes: pincodes(b.deliveryPincodes),
    min_order: amount(b.minOrder, 'Minimum order'),
    delivery_fee: amount(b.deliveryFee, 'Delivery fee'),
    free_delivery_min: amount(b.freeDeliveryMin, 'Free delivery amount'),
    delivery_note: c.clean(b.deliveryNote, 200)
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

module.exports = { HOUSE_ID, SHOP_STATES, SELLER_KINDS, SHOP_FIELDS, slug, amount, pincodes, profile, ownedBy, bySlug, deliveryRules, publicShop };
