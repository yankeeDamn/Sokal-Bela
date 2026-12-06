'use strict';
/* Delivery dates, weekly plans, surprise cake gifts and the Gatepass card.
   Loaded after /phase2-preview/app.js and before /js/account.js, and uses their
   globals. The server re-checks every rule here. */
const PLAN_KEY = 'sokal-bela-delivery-v1';
const MAX_DATES = 7;
const WEEKLY_KINDS = ['vegetable', 'dairy', 'newspaper', 'eggs'];
const plan = { mode: 'next', dates: [], days: [], gift: false };
const gate = { required: false, fee: 199, days: 30, hasGatepass: false, gatepassExpiryDate: null, paymentStatus: 'none' };

function savePlan() { try { localStorage.setItem(PLAN_KEY, JSON.stringify(plan)); } catch { /* storage may be blocked */ } }
function loadPlan() {
  try {
    const p = JSON.parse(localStorage.getItem(PLAN_KEY) || '{}');
    if (['next', 'dates', 'weekly'].includes(p.mode)) plan.mode = p.mode;
    if (Array.isArray(p.dates)) plan.dates = p.dates.filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= istDate(0)).slice(0, MAX_DATES);
    if (Array.isArray(p.days)) plan.days = p.days.filter(d => Number.isInteger(d) && d >= 0 && d <= 6);
    plan.gift = p.gift === true;
  } catch { /* keep defaults */ }
}
const cartHasCake = () => cartLines().some(l => l.product.kind === 'cake');
const giftActive = () => plan.gift && cartHasCake();
const deliveryCount = () => !giftActive() && plan.mode === 'dates' ? Math.max(1, plan.dates.length) : 1;
const planBlocksCheckout = () => !giftActive() && plan.mode === 'weekly';

function planText() {
  if (giftActive()) return '🎁 Surprise gift: date and time are chosen at checkout.';
  if (plan.mode === 'dates') return plan.dates.length ? '📅 Delivery on ' + plan.dates.map(fmtDate).join(', ') : '📅 Choose at least one delivery date.';
  if (plan.mode === 'weekly') return plan.days.length ? '🔁 Every ' + dayList(plan.days) : '🔁 Choose your delivery days.';
  return '🚚 One delivery. Enter your preferred time at checkout.';
}
function scheduleControls() {
  if (giftActive()) return '<p>' + planText() + '</p><button type="button" class="text-button" data-gift-cancel>Not a gift? Deliver to me instead</button>';
  const mode = (id, text) => '<label><input type="radio" name="plan-mode" data-plan-mode="' + id + '"' + (plan.mode === id ? ' checked' : '') + '> ' + text + '</label>';
  let extra = '';
  if (plan.mode === 'dates') {
    extra = '<div class="add-row"><label class="field">Delivery date<input type="date" id="plan-date" min="' + istDate(0) + '" max="' + istDate(60) + '"></label>' +
      '<button type="button" class="button outline" data-plan-date-add>Add date</button></div>' +
      '<div class="date-chips">' + plan.dates.map(d => '<button type="button" class="chip" data-plan-date-remove="' + d + '" aria-label="Remove ' + fmtDate(d) + '">' + fmtDate(d) + ' ✕</button>').join('') + '</div>' +
      '<p class="small">Your whole cart is delivered on each date you add (up to ' + MAX_DATES + '). Minimum order and delivery fee apply to each delivery.</p>';
  } else if (plan.mode === 'weekly') {
    extra = '<div class="day-picker">' + [1, 2, 3, 4, 5, 6, 0].map(d => '<label><input type="checkbox" data-plan-day="' + d + '"' + (plan.days.includes(d) ? ' checked' : '') + '> ' + DAY_NAMES[d] + '</label>').join('') +
      '<button type="button" class="text-button" data-plan-daily>Daily · প্রতিদিন</button></div>' +
      '<p class="small">Vegetables, dairy, newspapers and eggs move to a Morning Pass on these days. Chicken, mutton and cakes stay in your cart.</p>';
  }
  return '<fieldset class="plan-modes"><legend>Delivery schedule · ডেলিভারির দিন</legend>' + mode('next', 'One delivery') + mode('dates', 'Choose date(s)') + mode('weekly', 'Repeat weekly') + '</fieldset>' +
    extra + '<p class="plan-summary">' + planText() + '</p>';
}
// Called by renderCart() with the total of one delivery.
function renderDelivery(perDelivery) {
  const box = $('cart-schedule'); if (!box) return;
  const empty = !cartLines().length, gift = giftActive(), weekly = planBlocksCheckout(), n = deliveryCount();
  const grand = n > 1 ? '<p class="multi-total"><strong>' + n + ' deliveries × ' + money(perDelivery) + ' = ' + money(perDelivery * n) + '</strong></p>' : '';
  box.hidden = empty;
  box.innerHTML = empty ? '' : scheduleControls() + grand;
  $('checkout-go').hidden = !empty && weekly;
  $('weekly-go').hidden = empty || !weekly;
  $('checkout-schedule').innerHTML = '<p>' + planText() + '</p>' + grand;

  $('gift-toggle-row').hidden = !cartHasCake();
  $('gift-toggle').checked = plan.gift;
  const fields = $('gift-fields');
  fields.hidden = fields.disabled = !gift;
  $('gift-date').min = istDate(1); $('gift-date').max = istDate(60);
  const slot = $('slot-field'); slot.hidden = gift; slot.querySelector('input').disabled = gift;
  const online = document.querySelector('#checkout-form [name=paymentMethod][value=online]');
  if (online) {
    online.disabled = n > 1;
    if (n > 1 && online.checked) document.querySelector('#checkout-form [name=paymentMethod][value=cod]').checked = true;
  }
}
// Adds schedule/gift fields to the order payload. Returns false to stop checkout.
function checkoutExtras(values, lines) {
  const gift = {};
  for (const key of Object.keys(values)) if (key.startsWith('gift_')) { gift[key.slice(5)] = values[key]; delete values[key]; }
  if (gate.required && !gate.hasGatepass) { flash('Activate your ₹' + gate.fee + ' Gatepass to place this order.', true); $('gatepass-card').scrollIntoView(); return false; }
  if (giftActive()) {
    values.isSurpriseGift = true;
    values.giftDetails = gift;
    return true;
  }
  if (plan.mode === 'weekly') { go('cart'); return false; }
  if (plan.mode === 'dates') {
    if (!plan.dates.length) { flash('Choose at least one delivery date.', true); go('cart'); return false; }
    const short = lines.find(l => l.product.stock < l.qty * plan.dates.length);
    if (short) { flash('Not enough stock of ' + short.product.name_en + ' for ' + plan.dates.length + ' dates.', true); go('cart'); return false; }
    values.deliverySchedule = { type: 'dates', dates: plan.dates };
  }
  return true;
}
// Shows the schedule on the confirmation screen and returns it for WhatsApp.
function orderExtras(data, values) {
  const lines = [];
  if (values.isSurpriseGift) {
    const g = values.giftDetails;
    const slot = document.querySelector('#gift-fields option[value="' + g.timeSlot + '"]')?.textContent || g.timeSlot;
    lines.push('🎁 SURPRISE GIFT', 'Recipient: ' + g.recipientName + ' · ' + g.recipientPhone,
      'Deliver to: ' + g.recipientAddress + ', ' + g.recipientPincode, 'Date: ' + fmtDate(g.deliveryDate) + ' · ' + slot);
    if (g.cakeMessage) lines.push('Message on cake: ' + g.cakeMessage);
    if (g.giftNote) lines.push('Gift note: ' + g.giftNote);
  } else if (data.orders) {
    lines.push('Delivery dates:', ...data.orders.map(o => fmtDate(o.date) + ' · ' + o.orderNo + ' · ₹' + o.total));
  }
  $('success-schedule').innerHTML = lines.map(l => '<p>' + escapeHtml(l) + '</p>').join('');
  return lines.length ? '\n' + lines.join('\n') : '';
}
function afterOrder() {
  Object.assign(plan, { mode: 'next', dates: [], days: [], gift: false });
  savePlan(); renderCart();
}
function startWeeklyPlan() {
  if (!plan.days.length) return flash('Choose at least one delivery day.', true);
  const moving = cartLines().filter(l => WEEKLY_KINDS.includes(l.product.kind));
  if (!moving.length) return flash('Add vegetables, dairy, newspapers or eggs to set up a weekly plan.', true);
  const extra = moving.filter(l => !acct.draft.some(d => d.id === l.id)).length;
  if (acct.draft.length + extra > 20) return flash('A Morning Pass holds up to 20 products. Remove a few first.', true);
  for (const l of moving) {
    const line = acct.draft.find(d => d.id === l.id);
    if (line) line.qty = l.qty; else acct.draft.push({ id: l.id, qty: l.qty });
  }
  acct.days = [...plan.days]; acct.freq = plan.days.length === 7 ? 'daily' : 'custom';
  saveDraft();
  plan.mode = 'next'; plan.days = []; savePlan();
  cart = cart.filter(c => !moving.some(l => l.id === c.id)); persist();
  go('pass');
  flash(moving.length + ' item(s) moved to your weekly plan. Check the details and send the request.');
}

/* ---------- Gatepass ---------- */
async function refreshGatepass() {
  Object.assign(gate, { required: false }, shop.gatepass || {}, { hasGatepass: false, gatepassExpiryDate: null, paymentStatus: 'none' });
  if (gate.required && acct.user) {
    try { Object.assign(gate, (await api('/account?section=gatepass')).gatepass); } catch { /* the server still enforces it */ }
  }
  renderGatepass();
}
function renderGatepass() {
  const card = $('gatepass-card'); if (!card) return;
  card.hidden = !gate.required;
  if (!gate.required) return;
  const fee = '₹' + gate.fee;
  const ending = gate.hasGatepass && gate.gatepassExpiryDate <= istDate(7);
  card.classList.toggle('active-pass', gate.hasGatepass);
  let action = '';
  if (!acct.user) action = '<button type="button" class="button amber" data-gatepass-buy>Sign in to get Gatepass</button>';
  else if (!gate.hasGatepass || ending) {
    action = acct.online
      ? '<button type="button" class="button amber" data-gatepass-buy>' + (gate.hasGatepass ? 'Renew' : 'Pay') + ' ' + fee + '</button>'
      : '<a class="button amber" target="_blank" rel="noopener noreferrer" href="' + escapeHtml(wa('Hello Sokal Bela, I want to activate my ' + fee + ' Gatepass. My account phone: ' + acct.user.phone)) + '">Pay by UPI / cash via WhatsApp</a>';
  }
  card.innerHTML = gate.hasGatepass
    ? '<div><strong>🎫 Gatepass active · গেটপাস চালু</strong><p>Valid until ' + fmtDate(gate.gatepassExpiryDate) + '.</p></div>' + action
    : '<div><strong>🎫 ' + fee + ' Gatepass · গেটপাস</strong><p>A ' + fee + ' portal fee unlocks ordering and morning plans for ' + gate.days + ' days. Items and delivery are charged separately.</p>' +
      (gate.paymentStatus === 'pending' ? '<p>A payment is still being confirmed.</p>' : '') + '</div>' + action;
}
async function buyGatepass(button) {
  if (!acct.user) { acct.afterAuth = cart.length ? 'cart' : 'vegetables'; acct.authMode = 'login'; go('account'); return; }
  button.disabled = true;
  try {
    const r = await api('/payments?action=gatepass', { method: 'POST', body: JSON.stringify({ website: '' }) });
    if (r.alreadyPaid) { flash('Your Gatepass is already paid.'); return refreshGatepass(); }
    await launchCashfree(r);
  } catch (e) { flash(e.message, true); button.disabled = false; }
}

document.addEventListener('click', event => {
  const t = event.target;
  const buy = t.closest('[data-gatepass-buy]'); if (buy) { buyGatepass(buy); return; }
  if (t.closest('[data-gift-start]')) { plan.gift = true; savePlan(); renderCart(); flash('Add a cake, then enter the recipient details at checkout.'); return; }
  if (t.closest('[data-gift-cancel]')) { plan.gift = false; savePlan(); renderCart(); return; }
  if (t.closest('[data-plan-date-add]')) {
    const value = $('plan-date').value;
    if (!value || value < istDate(0) || value > istDate(60)) return flash('Pick a date within the next 60 days.', true);
    if (plan.dates.length >= MAX_DATES && !plan.dates.includes(value)) return flash('You can pick up to ' + MAX_DATES + ' dates.', true);
    plan.dates = [...new Set([...plan.dates, value])].sort(); savePlan(); renderCart(); return;
  }
  const remove = t.closest('[data-plan-date-remove]');
  if (remove) { plan.dates = plan.dates.filter(d => d !== remove.dataset.planDateRemove); savePlan(); renderCart(); return; }
  if (t.closest('[data-plan-daily]')) { plan.days = [0, 1, 2, 3, 4, 5, 6]; savePlan(); renderCart(); return; }
  if (t.id === 'weekly-go') startWeeklyPlan();
});
document.addEventListener('change', event => {
  const t = event.target;
  if (t.dataset.planMode) { plan.mode = t.dataset.planMode; savePlan(); renderCart(); return; }
  if (t.dataset.planDay !== undefined) {
    const d = Number(t.dataset.planDay);
    plan.days = t.checked ? [...new Set([...plan.days, d])].sort() : plan.days.filter(x => x !== d);
    savePlan(); renderCart(); return;
  }
  if (t.id === 'gift-toggle') { plan.gift = t.checked; savePlan(); renderCart(); }
});
// Deferred scripts all run before DOMContentLoaded, so istDate() exists by then.
document.addEventListener('DOMContentLoaded', loadPlan);
