'use strict';
// Minimal transactional email through Resend, using the same RESEND_API_KEY and
// EMAIL_FROM that order alerts already use. Never logs addresses or message text.
function configured() { return !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM); }
async function send({ to, subject, text }, send = globalThis.fetch) {
  if (!configured()) return { sent: false, reason: 'NOT_CONFIGURED' };
  try {
    const response = await send('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, text }),
      signal: AbortSignal.timeout(4500)
    });
    return response.ok ? { sent: true } : { sent: false, reason: 'EMAIL_HTTP_' + response.status };
  } catch { return { sent: false, reason: 'EMAIL_DELIVERY_ERROR' }; }
}
module.exports = { configured, send };
