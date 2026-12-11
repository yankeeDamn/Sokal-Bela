'use strict';
// Order status changes shared by the platform admin and shop sellers.
// Must run inside a transaction. Pass shopId to restrict to one shop's orders.
const c = require('./neon-core');
const ORDER_STATUS = Object.freeze(['new', 'confirmed', 'out_for_delivery', 'delivered', 'cancelled']);

// Sellers can only move an order forward (and cancel before delivery), so a
// delivered order cannot be cancelled afterwards to erase the platform fee.
const RANK = { new: 0, confirmed: 1, out_for_delivery: 2, delivered: 3 };
function sellerMayMove(from, to) {
  if (from === to) return true;
  if (to === 'cancelled') return from !== 'delivered';
  return from !== 'cancelled' && RANK[to] > RANK[from];
}
// Next one-tap step for the seller console.
const NEXT = { new: 'confirmed', confirmed: 'out_for_delivery', out_for_delivery: 'delivered' };

async function setStatus(client, orderId, status, shopId = null, { forwardOnly = false } = {}) {
  if (!ORDER_STATUS.includes(status)) throw c.bad('Invalid status.');
  const o = (await client.query(
    'SELECT id,order_no,status,payment_method,payment_status,is_surprise_gift FROM orders WHERE id=$1 AND ($2::bigint IS NULL OR shop_id=$2) FOR UPDATE',
    [orderId, shopId])).rows[0];
  if (!o) throw c.bad('Order not found.', 'NOT_FOUND', 404);
  if (forwardOnly && !sellerMayMove(o.status, status)) throw c.bad(o.status === 'delivered'
    ? 'This order is already delivered. Contact Sokal Bela support if it needs to be changed.'
    : 'An order can only move forward. Contact Sokal Bela support to undo a step.', 'CONFLICT', 409);
  if (o.status === 'cancelled' && status !== 'cancelled') throw c.bad('A cancelled order cannot be reopened. Ask the customer to place a new order.', 'CONFLICT', 409);
  if (o.status !== 'cancelled' && status === 'cancelled') {
    // Return reserved stock exactly once.
    await client.query('UPDATE products p SET stock=p.stock+i.qty,updated_at=NOW() FROM order_items i WHERE i.order_id=$1 AND i.product_id=p.id', [orderId]);
  }
  await client.query('UPDATE orders SET status=$2 WHERE id=$1', [orderId, status]);
  // Cash is collected when a COD order is delivered.
  if (status === 'delivered' && o.payment_method === 'cod' && !o.is_surprise_gift)
    await client.query("UPDATE orders SET payment_status='paid' WHERE id=$1", [orderId]);
  return o.order_no;
}
module.exports = { ORDER_STATUS, NEXT, sellerMayMove, setStatus };
