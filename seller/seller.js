'use strict';
/* Sokal Bela seller console. Talks only to /api/v2/auth and /api/v2/seller.
   Every action is scoped to the signed-in seller's own shop on the server. */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = n => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const dt = v => v ? new Date(v).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '—';
const pretty = v => String(v).replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const TONES = { new: 'amber', confirmed: 'blue', out_for_delivery: 'blue', delivered: 'green', cancelled: 'red', paid: 'green', unpaid: 'grey', pending: 'amber', active: 'green', suspended: 'red', rejected: 'red' };
const badge = v => '<span class="badge ' + (TONES[v] || 'grey') + '">' + esc(pretty(v)) + '</span>';
const ORDER_STATUSES = ['new', 'confirmed', 'out_for_delivery', 'delivered', 'cancelled'];
// One tap moves an order to its next step. Orders only move forward.
const NEXT = { new: ['confirmed', '✓ Confirm order'], confirmed: ['out_for_delivery', '🚚 Out for delivery'], out_for_delivery: ['delivered', '✅ Delivered'] };
const plural = (n, one, many = one + 's') => n + ' ' + (Number(n) === 1 ? one : many);
const shopUrl = s => location.origin + '/shops/?s=' + encodeURIComponent(s.slug);
const KIND_LABEL = { vegetable: '🥬 Vegetables', dairy: '🥛 Dairy', eggs: '🥚 Eggs', chicken: '🍗 Chicken', mutton: '🍖 Mutton', grocery: '🛒 Grocery', other: '📦 Other' };
const state = { view: 'overview', shop: null, user: null, signup: false, edit: '', orderStatus: '', stockFilter: '', search: '' };

async function api(action, { method = 'GET', query = {}, body } = {}) {
  let res;
  try {
    res = await fetch('/api/v2/seller?' + new URLSearchParams({ action, ...query }), { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch { throw Error('Cannot reach the server. Check your connection.'); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { showLogin(); throw Error('Please sign in again.'); }
  if (!res.ok) throw Object.assign(Error(data.error || 'Request failed (' + res.status + ')'), { code: data.code });
  return data;
}
async function auth(action, body) {
  const res = await fetch('/api/v2/auth?action=' + action, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Error(data.error || 'Request failed');
  return data;
}
let toastTimer;
function toast(msg, bad = false) { const t = $('toast'); t.textContent = msg; t.className = bad ? 'bad' : ''; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, 4500); }
async function act(action, body, ok = 'Saved') {
  try { await api(action, { method: 'POST', body }); toast(ok); await load(); } catch (e) { toast(e.message, true); }
}

/* ---------- shell ---------- */
const NAV = [['overview', '📊', 'Overview'], ['orders', '🧺', 'Orders'], ['products', '📦', 'Products'], ['settings', '⚙️', 'Shop & delivery']];
function drawNav() {
  const open = state.counts?.orders;
  $('nav').innerHTML = state.shop ? NAV.map(([id, icon, name]) => '<button data-view="' + id + '"' + (state.view === id ? ' aria-current="page"' : '') + '><span>' + icon + '</span>' + name +
    (id === 'orders' && open ? '<span class="count">' + open + '</span>' : '') + '</button>').join('') : '';
  $('title').textContent = state.shop ? (NAV.find(n => n[0] === state.view) || NAV[0])[2] : 'Register your shop';
}
function showLogin() { $('app').hidden = true; $('login').hidden = false; }
function showApp() { $('login').hidden = true; $('app').hidden = false; $('who').textContent = state.user.name + ' · ' + state.user.phone; }
function drawBanner() {
  const s = state.shop, b = $('banner');
  if (!s || s.status === 'active') { b.hidden = true; return; }
  const text = {
    pending: ['⏳ Waiting for approval', 'Sokal Bela will review your shop. You can add products now; customers see them once your shop is approved.', 'pending'],
    rejected: ['Application not approved', 'Update your shop details below and save to send it for review again.', 'bad'],
    suspended: ['Shop suspended', 'Customers cannot order from you right now. You can still finish open orders. Contact Sokal Bela support.', 'bad']
  }[s.status];
  b.className = 'banner ' + text[2]; b.hidden = false;
  b.innerHTML = '<strong>' + text[0] + '</strong>' + esc(text[1]) + (s.statusNote ? '<br><em>Note from Sokal Bela: ' + esc(s.statusNote) + '</em>' : '');
}
async function load() {
  const me = await api('me');
  state.user = me.user; state.shop = me.shop;
  showApp();
  $('shop-name').innerHTML = esc(state.shop ? state.shop.name : 'New shop') + '<small>Seller console</small>';
  $('public-link').hidden = !(state.shop && state.shop.status === 'active');
  if (state.shop) $('public-link').href = '/shops/?s=' + encodeURIComponent(state.shop.slug);
  drawBanner(); drawNav();
  const view = $('view');
  try { view.innerHTML = state.shop ? await VIEWS[state.view]() : registerForm(); }
  catch (e) { view.innerHTML = '<div class="panel"><p class="err">' + esc(e.message) + '</p></div>'; }
  if (state.shop) api('overview').then(o => { state.counts = { orders: o.kpis.new_orders }; lastNew = Number(o.kpis.new_orders); drawNav(); }).catch(() => {});
}
async function boot() {
  try { await load(); } catch (e) { if (!/sign in/i.test(e.message)) $('login-error').textContent = e.message; showLogin(); }
}

/* ---------- Registration & shop settings ---------- */
function shopFields(s = {}) {
  const v = k => esc(s[k] ?? '');
  return '<div class="form-row"><label>Shop name<input name="name" required maxlength="80" value="' + v('name') + '"></label>' +
    '<label>Shop phone (for customers)<input name="phone" inputmode="numeric" maxlength="10" required value="' + v('phone') + '"></label></div>' +
    '<label>Shop address<input name="address" required maxlength="300" value="' + v('address') + '"></label>' +
    '<label><span>About your shop <span class="hint">(optional, shown to customers)</span></span><textarea name="description" maxlength="500">' + v('description') + '</textarea></label>' +
    '<h3>Delivery · you deliver your own orders</h3>' +
    '<label><span>Pincodes you deliver to <span class="hint">separate with commas, e.g. 731224, 731225</span></span><input name="deliveryPincodes" required value="' + esc((s.deliveryPincodes || []).join(', ')) + '"></label>' +
    '<div class="form-row"><label>Minimum order (₹)<input name="minOrder" type="number" min="0" step="1" value="' + (s.minOrder ?? 0) + '"></label>' +
    '<label>Delivery fee (₹)<input name="deliveryFee" type="number" min="0" step="1" value="' + (s.deliveryFee ?? 0) + '"></label>' +
    '<label><span>Free delivery from (₹) <span class="hint">0 = never free</span></span><input name="freeDeliveryMin" type="number" min="0" step="1" value="' + (s.freeDeliveryMin ?? 0) + '"></label></div>' +
    '<label><span>Delivery note <span class="hint">e.g. "Delivers 5–8 pm, same day"</span></span><input name="deliveryNote" maxlength="200" value="' + v('deliveryNote') + '"></label>';
}
function registerForm() {
  return '<section class="panel reg"><h2>Open your shop on Sokal Bela</h2><p class="sub">Tell us about your shop. We review every application, usually within a day. ' +
    'You keep your own customers\' orders and deliver them yourself; customers pay you cash or UPI on delivery.</p>' +
    '<form id="register-form" class="grid-form">' + shopFields() +
    '<label><span>Shop web name <span class="hint">your page will be sokal-bela.vercel.app/shops/?s=<em>this</em>. Letters, numbers and dashes.</span></span><input name="slug" maxlength="40" placeholder="e.g. maa-tara-grocery"></label>' +
    '<p><button class="btn primary" type="submit">Submit for approval</button></p></form></section>';
}
const VIEWS = {};
VIEWS.settings = async () => {
  const s = state.shop;
  return '<section class="panel reg"><h2>' + esc(s.name) + ' ' + badge(s.status) + '</h2><p class="sub">Web name: <strong>' + esc(s.slug) + '</strong> · Sokal Bela platform fee: <strong>' + s.commissionPct + '%</strong> of the item total on delivered orders.</p>' +
    (s.status === 'suspended' ? '<p class="err">Shop details are locked while suspended.</p>' : '<form id="profile-form">' + shopFields(s) + '<p><button class="btn primary" type="submit">' + (s.status === 'rejected' ? 'Save and send for review' : 'Save changes') + '</button></p></form>') + '</section>';
};

/* ---------- Overview ---------- */
VIEWS.overview = async () => {
  const o = await api('overview'), k = o.kpis;
  const kpi = (l, v, s) => '<div class="kpi"><div class="l">' + l + '</div><div class="v">' + v + '</div><div class="s">' + s + '</div></div>';
  const s = state.shop, live = Number(k.live_products);
  const steps = [
    ['Shop details sent', true],
    ['Add at least 3 products with price and stock', live >= 3, '<button class="linkbtn dark" data-view="products">Add products →</button>'],
    ['Approved by Sokal Bela', s.status === 'active', s.status === 'pending' ? '<span class="hint">Usually within a day</span>' : ''],
    ['Share your shop link with customers', s.status === 'active' && Number(k.orders_today) + Number(k.open_orders) > 0 || !!localStorageGet('shared-' + s.slug)]
  ];
  const checklist = steps.every(x => x[1]) ? '' : '<section class="panel checklist"><h2>Getting started</h2><ol>' +
    steps.map(([t, done, extra]) => '<li class="' + (done ? 'done' : '') + '">' + (done ? '✅ ' : '⬜ ') + esc(t) + (done || !extra ? '' : ' ' + extra) + '</li>').join('') + '</ol></section>';
  const share = s.status === 'active' ? '<section class="panel share"><h2>Your shop link</h2><p class="sub">Send this to your customers. They can order and you deliver.</p>' +
    '<div class="row"><input id="share-url" readonly value="' + esc(shopUrl(s)) + '" aria-label="Your shop link"><button class="btn small" data-copy-link>Copy</button>' +
    '<a class="btn small primary" data-shared target="_blank" rel="noopener noreferrer" href="https://wa.me/?text=' + encodeURIComponent('Order from ' + s.name + ' on Sokal Bela: ' + shopUrl(s)) + '">Share on WhatsApp</a></div></section>' : '';
  return checklist + share + '<div class="kpis">' + kpi('New orders', k.new_orders, plural(k.open_orders, 'open order') + ' in total') + kpi('Orders today', k.orders_today, 'Since midnight') +
    kpi('Sales · 30 days', inr(k.sales_30d), 'Excluding cancelled') + kpi('Platform fees · 30 days', inr(k.fees_30d), state.shop.commissionPct + '% on delivered orders') +
    kpi('Products on sale', k.live_products, '<button class="linkbtn dark" data-view="products">Manage →</button>') + '</div>' +
    '<div class="grid3"><section class="panel"><h2>Latest orders</h2><p class="sub"><button class="linkbtn dark" data-view="orders">All orders →</button></p><ul class="list">' +
    (o.recentOrders.map(r => '<li><div><strong>' + esc(r.order_no) + '</strong><small>' + esc(r.customer_name) + ' · ' + dt(r.created_at) + '</small></div><div style="text-align:right">' + inr(r.total) + '<small>' + badge(r.status) + '</small></div></li>').join('') || '<li class="empty">No orders yet. Share your shop page with customers.</li>') + '</ul></section>' +
    '<section class="panel"><h2>Low stock</h2><p class="sub">Products on sale with 5 or fewer left</p><ul class="list">' +
    (o.lowStock.map(r => '<li><div>' + esc(r.name_en) + '</div><strong>' + r.stock + ' left</strong></li>').join('') || '<li class="empty">Everything is stocked.</li>') + '</ul></section></div>';
};

/* ---------- Orders ---------- */
VIEWS.orders = async () => {
  const r = await api('orders', { query: { status: state.orderStatus } });
  const opt = cur => ORDER_STATUSES.map(v => '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + pretty(v) + '</option>').join('');
  const locked = state.shop.status !== 'active' && state.shop.status !== 'suspended';
  return '<div class="toolbar"><select id="f-status" aria-label="Status"><option value="">All statuses</option>' + opt(state.orderStatus) + '</select><span class="sub">' + plural(r.total, 'order') + '</span></div>' +
    '<section class="panel scroll">' + (r.orders.length ? '<table class="tbl"><thead><tr><th>Order</th><th>Deliver to</th><th>Items</th><th class="num">Total</th><th>Payment</th><th>Status</th></tr></thead><tbody>' +
      r.orders.map(o => '<tr><td><strong>' + esc(o.order_no) + '</strong><small>' + dt(o.created_at) + '</small><small>🕒 ' + esc(o.delivery_slot) + '</small></td>' +
        '<td>' + esc(o.customer_name) + '<small><a href="tel:' + esc(o.phone) + '">' + esc(o.phone) + '</a> · <a href="https://wa.me/' + '91' + esc(o.phone) + '" target="_blank" rel="noopener noreferrer">WhatsApp</a></small><small>' + esc(o.address) + ', ' + esc(o.pincode) + '</small>' + (o.notes ? '<small>📝 ' + esc(o.notes) + '</small>' : '') + '</td>' +
        '<td>' + o.items.map(i => esc(i.name) + ' × ' + i.qty).join('<br>') + '</td>' +
        '<td class="num"><strong>' + inr(o.total) + '</strong>' + (Number(o.delivery_fee) ? '<small>incl. ' + inr(o.delivery_fee) + ' delivery</small>' : '') + (Number(o.commission_amount) ? '<small>Platform fee ' + inr(o.commission_amount) + '</small>' : '') + '</td>' +
        '<td>' + badge(o.payment_status) + (o.payment_method === 'cod' && o.status !== 'cancelled' && !locked ? '<div class="row" style="margin-top:6px"><button class="btn small" data-pay="' + o.id + '" data-to="' + (o.payment_status === 'paid' ? 'unpaid' : 'paid') + '">' + (o.payment_status === 'paid' ? 'Mark unpaid' : 'Mark paid') + '</button></div>' : '') + '</td>' +
        '<td>' + badge(o.status) + (locked || !NEXT[o.status] ? '' : '<div class="row" style="margin-top:6px"><button class="btn small primary" data-next="' + o.id + '" data-to="' + NEXT[o.status][0] + '">' + NEXT[o.status][1] + '</button>' +
          '<button class="btn small" data-cancel-order="' + o.id + '">Cancel</button></div>') + '</td></tr>').join('') + '</tbody></table>'
      : '<p class="empty">No orders' + (state.orderStatus ? ' with this status' : ' yet') + '.</p>') + '</section>';
};

/* ---------- Products & inventory ---------- */
VIEWS.products = async () => {
  const r = await api('products', { query: { stock: state.stockFilter || '', q: state.search || '' } }), m = r.summary;
  const canEdit = state.shop.status === 'pending' || state.shop.status === 'active';
  const opts = (list, cur, label = x => x) => list.map(v => '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + esc(label(v)) + '</option>').join('');
  const form = (p = {}) => '<div class="form-row"><label>Name<input type="text" name="name_en" required maxlength="120" value="' + esc(p.name_en || '') + '"></label>' +
    '<label><span>Bengali name <span class="hint">optional</span></span><input type="text" name="name_bn" maxlength="120" value="' + esc(p.name_bn && p.name_bn !== p.name_en ? p.name_bn : '') + '"></label>' +
    '<label>Type<select name="kind">' + opts(r.kinds, p.kind || 'grocery', k => KIND_LABEL[k] || k) + '</select></label>' +
    '<label><span>Category <span class="hint">e.g. Oil, Rice</span></span><input type="text" name="category" maxlength="80" value="' + esc(p.category || '') + '"></label></div>' +
    '<div class="form-row"><label>Price (₹)<input name="price" type="number" min="0" step="0.5" required value="' + (p.price ?? '') + '"></label>' +
    '<label>Unit<select name="unit">' + opts(r.units, p.unit || 'pack') + '</select></label>' +
    '<label><span>Pack size <span class="hint">e.g. 1 L, 500 g</span></span><input type="text" name="pack_size" maxlength="40" value="' + esc(p.pack_size || '') + '"></label>' +
    '<label>Stock<input name="stock" type="number" min="0" step="1" value="' + (p.stock ?? 0) + '"></label>' +
    '<label>Emoji<input type="text" name="emoji" maxlength="16" value="' + esc(p.emoji || '🛒') + '"></label></div>' +
    '<label><span>Image URL <span class="hint">optional, https:// only</span></span><input type="text" name="image_url" maxlength="500" value="' + esc(p.image_url || '') + '"></label>' +
    '<label class="inl"><input type="checkbox" name="active"' + (p.active !== false ? ' checked' : '') + '> On sale</label>';
  const editing = state.edit && state.edit !== 'new' ? r.products.find(p => p.id === state.edit) : null;
  const chip = (v, label, n) => '<button class="btn small' + ((state.stockFilter || '') === v ? ' primary' : '') + '" data-stockfilter="' + v + '">' + label + ' · ' + n + '</button>';
  const kpi = (l, v, sub) => '<div class="kpi"><div class="l">' + l + '</div><div class="v">' + v + '</div><div class="s">' + sub + '</div></div>';
  const editor = canEdit && (state.edit === 'new' || editing) ? '<section class="panel"><h2>' + (editing ? 'Edit ' + esc(editing.name_en) : 'Add a product') + '</h2>' +
    '<form id="product-form" data-id="' + (editing ? editing.id : '') + '">' + form(editing || {}) + '<p><button class="btn primary" type="submit">' + (editing ? 'Save product' : 'Add product') + '</button>' +
    ' <button class="btn" type="button" data-cancel-edit>Cancel</button></p></form></section>' : '';
  return '<div class="kpis">' + kpi('Products', m.total, m.live + ' on sale') + kpi('Low stock', m.low, '5 or fewer left') + kpi('Out of stock', m.out, 'Customers cannot buy these') +
    kpi('Stock value', inr(m.stock_value), 'Price × stock, on sale') + '</div>' +
    (canEdit ? '' : '<p class="err">Products are locked while your shop is ' + esc(state.shop.status) + '.</p>') + editor +
    '<div class="toolbar">' + chip('', 'All', m.total) + chip('low', 'Low stock', m.low) + chip('out', 'Out of stock', m.out) + chip('off', 'Off sale', m.off) +
    '<input id="inv-q" type="search" placeholder="Search products" value="' + esc(state.search || '') + '" aria-label="Search products"><button class="btn small" data-search>Search</button>' +
    (canEdit && !state.edit ? '<button class="btn small primary" data-edit="new">+ Add product</button>' : '') + '</div>' +
    '<p class="sub">Change price, stock or on-sale and press Save. To receive new stock, type the units in "Add / remove" (use a minus for damaged or sold offline) and press Apply.</p>' +
    '<section class="panel scroll">' + (r.products.length ? '<table class="tbl"><thead><tr><th>Product</th><th>Price (₹)</th><th>Stock</th><th>Add / remove</th><th>On sale</th><th></th></tr></thead><tbody>' +
      r.products.map(p => '<tr data-prow="' + p.id + '"><td>' + esc(p.emoji) + ' <strong>' + esc(p.name_en) + '</strong><small>' + esc(KIND_LABEL[p.kind] || p.kind) + ' · ' + esc(p.category) + (p.pack_size ? ' · ' + esc(p.pack_size) : '') + '</small></td>' +
        '<td><input class="inl" type="number" min="0" step="0.5" value="' + esc(p.price) + '" data-f="price" aria-label="Price of ' + esc(p.name_en) + '"' + (canEdit ? '' : ' disabled') + '><small>per ' + esc(p.unit) + '</small></td>' +
        '<td><input class="inl sm" type="number" min="0" step="1" value="' + p.stock + '" data-f="stock" aria-label="Stock of ' + esc(p.name_en) + '"' + (canEdit ? '' : ' disabled') + '>' +
          (p.stock === 0 ? '<small class="err">Out of stock</small>' : p.stock <= 5 ? '<small class="warn">Low</small>' : '') + '</td>' +
        '<td>' + (canEdit ? '<div class="row"><input class="inl sm" type="number" step="1" placeholder="+10" data-delta="' + p.id + '" aria-label="Units to add or remove"><button class="btn small" data-adjust="' + p.id + '">Apply</button></div>' : '—') + '</td>' +
        '<td><label class="inl"><input type="checkbox" data-f="active"' + (p.active ? ' checked' : '') + (canEdit ? '' : ' disabled') + '> ' + (p.active ? 'On' : 'Off') + '</label></td>' +
        '<td>' + (canEdit ? '<div class="row"><button class="btn small primary" data-quick="' + p.id + '">Save</button><button class="btn small" data-edit="' + p.id + '">Edit</button></div>' : '') + '</td></tr>').join('') + '</tbody></table>'
      : '<p class="empty">' + (state.stockFilter || state.search ? 'No products match.' : 'No products yet. Press "+ Add product" to list your first one.') + '</p>') + '</section>';
};

function localStorageGet(k) { try { return localStorage.getItem('sokal-bela-seller-' + k); } catch { return null; } }
function localStorageSet(k, v) { try { localStorage.setItem('sokal-bela-seller-' + k, v); } catch { /* private mode */ } }

// Check for new orders every minute while the console is open.
let lastNew = null;
setInterval(async () => {
  if (document.hidden || !state.shop || $('app').hidden) return;
  try {
    const o = await api('overview'), n = Number(o.kpis.new_orders);
    if (lastNew !== null && n > lastNew) {
      toast('🔔 ' + plural(n - lastNew, 'new order') + ' received');
      if (state.view === 'orders' || state.view === 'overview') load();
    }
    lastNew = n; state.counts = { orders: n }; drawNav();
    document.title = (n ? '(' + n + ') ' : '') + 'Seller console · Sokal Bela';
  } catch { /* try again next minute */ }
}, 60000);

/* ---------- events ---------- */
const shopBody = f => Object.fromEntries(new FormData(f));
function productBody(f) {
  const v = Object.fromEntries(new FormData(f));
  return { ...v, price: Number(v.price), stock: Number(v.stock || 0), active: f.elements.active.checked };
}
document.addEventListener('click', async e => {
  const t = e.target;
  const nav = t.closest('[data-view]'); if (nav) { state.view = nav.dataset.view; state.edit = ''; location.hash = state.view; $('side').classList.remove('open'); return load(); }
  if (t.closest('#menu')) return $('side').classList.toggle('open');
  if (t.closest('#refresh')) return load();
  if (t.closest('#logout')) { try { await auth('logout'); } catch { /* ignore */ } return showLogin(); }
  if (t.closest('#auth-toggle')) {
    state.signup = !state.signup;
    $('name-field').hidden = !state.signup;
    $('auth-submit').textContent = state.signup ? 'Create account' : 'Sign in';
    $('auth-toggle').textContent = state.signup ? 'Already have an account? Sign in' : 'New here? Create an account';
    return;
  }
  const ed = t.closest('[data-edit]'); if (ed) { state.edit = ed.dataset.edit; await load(); return window.scrollTo({ top: 0, behavior: 'smooth' }); }
  if (t.closest('[data-cancel-edit]')) { state.edit = ''; return load(); }
  const sf = t.closest('[data-stockfilter]'); if (sf) { state.stockFilter = sf.dataset.stockfilter; return load(); }
  if (t.closest('[data-search]')) { state.search = $('inv-q').value.trim(); return load(); }
  const qk = t.closest('[data-quick]');
  if (qk) {
    const row = document.querySelector('[data-prow="' + qk.dataset.quick + '"]'), f = n => row.querySelector('[data-f="' + n + '"]');
    return act('product-quick', { id: qk.dataset.quick, price: Number(f('price').value), stock: Number(f('stock').value), active: f('active').checked }, 'Saved');
  }
  const adj = t.closest('[data-adjust]');
  if (adj) {
    const n = Number(document.querySelector('[data-delta="' + adj.dataset.adjust + '"]').value);
    if (!Number.isInteger(n) || n === 0) return toast('Enter a whole number like 10, or -3 to remove.', true);
    return act('stock-adjust', { id: adj.dataset.adjust, delta: n }, (n > 0 ? 'Added ' + n : 'Removed ' + -n) + ' to stock');
  }
  const nx = t.closest('[data-next]'); if (nx) { nx.disabled = true; return act('order-status', { id: nx.dataset.next, status: nx.dataset.to }, 'Order updated'); }
  const co = t.closest('[data-cancel-order]');
  if (co) { if (!confirm('Cancel this order? Its stock will be returned. Please tell the customer.')) return; return act('order-status', { id: co.dataset.cancelOrder, status: 'cancelled' }, 'Order cancelled'); }
  if (t.closest('[data-copy-link]')) {
    const v = $('share-url').value; localStorageSet('shared-' + state.shop.slug, '1');
    try { await navigator.clipboard.writeText(v); toast('Link copied'); } catch { $('share-url').select(); toast('Press Ctrl+C (or long-press) to copy'); }
    return;
  }
  if (t.closest('[data-shared]')) localStorageSet('shared-' + state.shop.slug, '1');
  const pay = t.closest('[data-pay]'); if (pay) return act('order-payment', { id: pay.dataset.pay, paymentStatus: pay.dataset.to }, 'Payment updated');
});
document.addEventListener('change', e => {
  if (e.target.id === 'f-status') { state.orderStatus = e.target.value; return load(); }
});
document.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  if (f.id === 'auth-form') {
    const err = $('login-error'); err.textContent = '';
    const v = Object.fromEntries(new FormData(f));
    try {
      if (state.signup) await auth('signup', { name: v.name, phone: v.phone, password: v.password, website: v.website });
      else await auth('login', { phone: v.phone, password: v.password, website: v.website });
      await load();
    } catch (x) { err.textContent = x.message; }
  }
  if (f.id === 'register-form') {
    try { await api('register', { method: 'POST', body: shopBody(f) }); toast('Shop submitted for approval'); state.view = 'products'; await load(); }
    catch (x) { toast(x.message, true); }
  }
  if (f.id === 'profile-form') act('profile', shopBody(f), 'Shop details saved');
  if (f.id === 'product-form') {
    const id = f.dataset.id;
    try { await api(id ? 'product-save' : 'product-create', { method: 'POST', body: { ...productBody(f), ...(id ? { id } : {}) } }); toast(id ? 'Product saved' : 'Product added'); state.edit = ''; await load(); }
    catch (x) { toast(x.message, true); }
  }
});
window.addEventListener('keydown', e => {
  if (e.key === 'Escape') $('side').classList.remove('open');
  if (e.key === 'Enter' && e.target.id === 'inv-q') { e.preventDefault(); state.search = e.target.value.trim(); load(); }
});
{ const h = location.hash.slice(1); if (NAV.some(n => n[0] === h)) state.view = h; }
boot();
