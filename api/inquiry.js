'use strict';
// Messages from the /contact form. Saved in Neon next to bulk and catering
// enquiries (see db/phase9.sql).
const c = require('../lib/neon-core');
const emailRE = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
module.exports = async function handler(req, res) {
  if (!c.allow(req, res, 'POST')) return;
  try {
    const body = req.body || {};
    // Honeypot: return the same success response while dropping automated submissions.
    if (body.website) return c.respond(res, 200, { ok: true });
    const name = c.clean(body.name, 80);
    const email = c.clean(body.email, 254).toLowerCase();
    const phone = String(body.phone || '').replace(/\D/g, '');
    const message = c.clean(body.message, 2000);
    if (name.length < 2 || (email && !emailRE.test(email)) ||
        (phone && !/^[6-9]\d{9}$/.test(phone)) || (!email && !phone) || message.length < 10)
      throw c.bad('Add your name, valid contact details, and a message of at least 10 characters.');
    await c.enforceLimit(req, 'inquiry', 5, 60);
    await c.db().query(
      "INSERT INTO bulk_requests(request_type,contact_name,phone,email,notes) VALUES('contact',$1,$2,$3,$4)",
      [name, phone, email, message]);
    return c.respond(res, 200, { ok: true, message: 'Your inquiry has been received.' });
  } catch (e) { return c.fail(res, e); }
};
