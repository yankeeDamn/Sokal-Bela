'use strict';
// Optional WhatsApp order alerts through the WhatsApp Business Cloud API (Meta).
// Runs after the order is saved and independently of the email alert: if it is
// not configured or the call fails, the order and the email are unaffected.
//
// Environment (Vercel):
//   WHATSAPP_TOKEN        permanent access token
//   WHATSAPP_PHONE_ID     sending phone number ID
//   ADMIN_WHATSAPP        owner number(s) that receive every order, comma separated, 10 digits
//   WHATSAPP_NOTIFY_SHOPS optional, 'true' also messages partner shops about their own orders
//   WHATSAPP_TEMPLATE     optional approved template name (needed to message people
//                         who have not written to you in the last 24 hours)
//   WHATSAPP_TEMPLATE_LANG optional, default en
// A template takes one body variable: the order summary text.
const c = require('./neon-core');

const configured = () => !!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID);
const intl = p => { const d = String(p || '').replace(/\D/g, ''); return /^[6-9][0-9]{9}$/.test(d) ? '91' + d : /^91[6-9][0-9]{9}$/.test(d) ? d : ''; };
const oneLine = v => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();

// The owner gets every order, Sokal Bela's and partners'. Set WHATSAPP_NOTIFY_SHOPS=true
// later to also message each partner shop about its own orders.
function recipients(order) {
  const raw = String(process.env.ADMIN_WHATSAPP || '').split(',');
  if (order.is_house === false && process.env.WHATSAPP_NOTIFY_SHOPS === 'true') raw.push(order.shop_phone);
  return [...new Set(raw.map(intl).filter(Boolean))].slice(0, 4);
}
function summary(o) {
  const money = x => '₹' + Number(x).toFixed(2);
  const items = (o.items || []).map(i => i.name + ' × ' + i.qty).join(', ');
  return [
    (o.is_house === false ? 'New order for ' + oneLine(o.shop_name) : 'New Sokal Bela order') + ' ' + o.order_no,
    items, 'Total ' + money(o.total) + (o.payment_method === 'cod' ? ' (pay on delivery)' : ''),
    oneLine(o.customer_name) + ' ' + o.phone, oneLine(o.address) + ', ' + o.pincode, oneLine(o.delivery_slot)
  ].join(' | ').slice(0, 900);
}
function payload(to, text) {
  if (process.env.WHATSAPP_TEMPLATE) return {
    messaging_product: 'whatsapp', to, type: 'template',
    template: { name: process.env.WHATSAPP_TEMPLATE, language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'en' },
      components: [{ type: 'body', parameters: [{ type: 'text', text: text.replace(/\s*\|\s*/g, ' · ') }] }] }
  };
  return { messaging_product: 'whatsapp', to, type: 'text', text: { preview_url: false, body: text.replace(/\s*\|\s*/g, '\n') } };
}
async function notify(orderId, send = globalThis.fetch) {
  if (!configured()) return { sent: 0, reason: 'NOT_CONFIGURED' };
  const id = String(orderId);
  if (!/^[1-9][0-9]{0,14}$/.test(id)) return { sent: 0, reason: 'BAD_ID' };
  try {
    const r = await c.db().query(
      "SELECT o.order_no,o.customer_name,o.phone,o.address,o.pincode,o.delivery_slot,o.total::text,o.payment_method,sh.is_house,sh.name AS shop_name,sh.phone AS shop_phone," +
      "COALESCE((SELECT json_agg(json_build_object('name',i.name_snapshot,'qty',i.qty) ORDER BY i.id) FROM order_items i WHERE i.order_id=o.id),'[]'::json) AS items " +
      "FROM orders o LEFT JOIN shops sh ON sh.id=o.shop_id WHERE o.id=$1", [id]);
    if (!r.rowCount) return { sent: 0, reason: 'ORDER_NOT_FOUND' };
    const order = r.rows[0], text = summary(order);
    let sent = 0, reason = recipients(order).length ? 'WHATSAPP_REJECTED' : 'NO_RECIPIENT';
    for (const to of recipients(order)) {
      const res = await send('https://graph.facebook.com/v21.0/' + encodeURIComponent(process.env.WHATSAPP_PHONE_ID) + '/messages', {
        method: 'POST', headers: { Authorization: 'Bearer ' + process.env.WHATSAPP_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload(to, text)), signal: AbortSignal.timeout(4500)
      });
      if (res.ok) sent++; else reason = 'WHATSAPP_HTTP_' + res.status;
    }
    if (!sent) console.error('WhatsApp alert:', reason);
    return { sent, reason: sent ? undefined : reason };
  } catch (e) {
    console.error('WhatsApp alert:', e.name === 'TimeoutError' ? 'TIMEOUT' : 'ERROR');
    return { sent: 0, reason: 'ERROR' };
  }
}
module.exports = { configured, recipients, summary, notify };
