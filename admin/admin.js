'use strict';
/* Sokal Bela admin console. Talks only to /api/v2/auth and /api/v2/admin.
   Every action is re-checked on the server; hiding a button here is cosmetic. */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = n => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const dt = v => v ? new Date(v).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '—';
const dOnly = v => v ? new Date(v + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—';
const TONES = { new: 'amber', confirmed: 'blue', out_for_delivery: 'blue', delivered: 'green', cancelled: 'red', pending: 'amber', active: 'green', paused: 'grey', paid: 'green', unpaid: 'grey', failed: 'red', created: 'amber', expired: 'red', blocked: 'red', suspended: 'red', rejected: 'red', login_success: 'green', login_failed: 'red', login_blocked: 'red', signup: 'blue', logout: 'grey', password_changed: 'amber', admin_action: 'blue' };
const pretty = v => String(v).replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const badge = v => '<span class="badge ' + (TONES[v] || 'grey') + '">' + esc(pretty(v)) + '</span>';
const FREQ = { daily: 'Daily', mon_sat: 'Mon–Sat', weekly: 'Weekly' };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const freqText = s => s.frequency === 'custom' ? 'Every ' + (s.weekdays || []).map(d => DAYS[d]).join(', ') : FREQ[s.frequency];
const KINDS = [['vegetable', 'Vegetables', 'kg', '🥬'], ['dairy', 'Milk & dairy', 'pack', '🥛'], ['newspaper', 'Newspapers', 'piece', '📰'], ['eggs', 'Eggs', 'pack', '🥚'], ['chicken', 'Chicken', 'pack', '🍗'], ['mutton', 'Mutton', 'pack', '🍖'], ['cake', 'Cakes', 'pack', '🎂']];
const UNITS = ['kg', 'g', 'piece', 'bunch', 'litre', 'ml', 'pack'];
// Delivery date, multi-date position and surprise gift details for one order.
function scheduleHtml(o) {
  const p = o.delivery_schedule, g = o.gift_details;
  let out = o.delivery_date ? '<small><strong>📅 ' + dOnly(o.delivery_date) + '</strong>' + (p && p.dates.length > 1 ? ' · ' + p.sequence + ' of ' + p.dates.length + ' (' + esc(p.groupRef) + ')' : '') + '</small>' : '';
  if (o.is_surprise_gift && g) out += '<div class="gift-box"><strong>🎁 SURPRISE GIFT</strong><small>Deliver to: ' + esc(g.recipientName) + ' · <a href="tel:' + esc(g.recipientPhone) + '">' + esc(g.recipientPhone) + '</a></small>' +
    '<small>' + esc(g.recipientAddress) + ', ' + esc(g.recipientPincode) + '</small>' + (g.cakeMessage ? '<small>On cake: “' + esc(g.cakeMessage) + '”</small>' : '') + (g.giftNote ? '<small>Note: ' + esc(g.giftNote) + '</small>' : '') +
    '<small>Do not collect cash from the recipient.</small></div>';
  return out;
}
const state = { view: 'overview', admin: null, counts: {}, page: {} };

async function api(action, { method = 'GET', query = {}, body } = {}) {
  const qs = new URLSearchParams({ action, ...query }).toString();
  let res;
  try {
    res = await fetch('/api/v2/manage?' + qs, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch { throw Error('Cannot reach the server. Check your connection.'); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { showLogin(); throw Error('Please sign in again.'); }
  if (!res.ok) throw Error(data.error || 'Request failed (' + res.status + ')');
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
  try { await api(action, { method: 'POST', body }); toast(ok); await render(); } catch (e) { toast(e.message, true); }
}

/* ---------- shell ---------- */
const NAV = [['overview', '📊', 'Overview'], ['orders', '🧺', 'Orders'], ['shops', '🏪', 'Partner shops'], ['deliveries', '🚚', 'Deliveries'], ['passes', '🌅', 'Morning Passes'], ['products', '🥛', 'Products & prices'], ['gatepass', '🎫', 'Gatepass'], ['customers', '👥', 'Customers'], ['payments', '💳', 'Payments'], ['logs', '🔐', 'Sign-in logs']];
function drawNav() {
  $('nav').innerHTML = NAV.map(([id, icon, name]) => '<button data-view="' + id + '"' + (state.view === id || (id === 'shops' && /^shop(stock|edit)$/.test(state.view)) ? ' aria-current="page"' : '') + '><span>' + icon + '</span>' + name +
    (state.counts[id] ? '<span class="count">' + state.counts[id] + '</span>' : '') + '</button>').join('');
  const sub = { shopstock: 'Partner shop · products & stock', shopedit: 'Partner shop · details' }[state.view];
  $('title').textContent = sub || (NAV.find(n => n[0] === state.view) || NAV[0])[2];
}
function showLogin() { $('app').hidden = true; $('login').hidden = false; }
function showApp() { $('login').hidden = true; $('app').hidden = false; $('who').textContent = state.admin.name + ' · ' + state.admin.phone; }
async function boot() {
  try {
    const r = await (await fetch('/api/v2/auth?action=me', { credentials: 'same-origin' })).json();
    if (r.user?.role === 'admin') { state.admin = r.user; showApp(); const h = location.hash.slice(1); if (NAV.some(n => n[0] === h)) state.view = h; return render(); }
    if (r.user) { $('login-error').textContent = 'This account is not an administrator.'; }
  } catch { $('login-error').textContent = 'Cannot reach the server.'; }
  showLogin();
}
async function render() {
  drawNav();
  const view = $('view');
  try { view.innerHTML = await VIEWS[state.view](); } catch (e) { if (!/sign in/i.test(e.message)) view.innerHTML = '<div class="panel"><p class="err">' + esc(e.message) + '</p></div>'; return; }
  bindView();
  api('overview').then(o => { state.counts = { orders: o.kpis.open_orders, passes: o.kpis.pending_passes, deliveries: o.kpis.due_today, shops: o.kpis.pending_shops }; drawNav(); }).catch(() => {});
}

/* ---------- Overview ---------- */
function salesChart(series) {
  const W = 640, H = 220, L = 46, B = 28, T = 10, n = series.length;
  const max = Math.max(1, ...series.map(d => d.sales)), nice = Math.pow(10, Math.floor(Math.log10(max))), top = Math.ceil(max / nice * 2) / 2 * nice || 1;
  const step = (W - L) / n, bw = Math.min(24, step - 8);
  const y = v => T + (H - T - B) * (1 - v / top);
  let g = '';
  for (let i = 0; i <= 4; i++) { const v = top * i / 4; g += '<line class="grid-line" x1="' + L + '" x2="' + W + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text x="' + (L - 8) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + (v >= 1000 ? Math.round(v / 100) / 10 + 'k' : Math.round(v)) + '</text>'; }
  const bars = series.map((d, i) => {
    const x = L + i * step + (step - bw) / 2, h = Math.max(d.sales > 0 ? 3 : 0, (H - T - B) * d.sales / top), yy = H - B - h, r = Math.min(4, h);
    const lbl = new Date(d.day + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    return '<g class="col" data-tip="' + esc(lbl + ' · ' + inr(d.sales) + ' · ' + d.orders + ' order' + (d.orders === 1 ? '' : 's')) + '" tabindex="0" role="img" aria-label="' + esc(lbl + ': ' + inr(d.sales) + ', ' + d.orders + ' orders') + '">' +
      '<rect class="bar-hit" x="' + (L + i * step) + '" y="' + T + '" width="' + step + '" height="' + (H - T - B) + '" fill="transparent"/>' +
      (h > 0 ? '<path class="bar-rect" d="M' + x + ' ' + (H - B) + 'V' + (yy + r) + 'Q' + x + ' ' + yy + ' ' + (x + r) + ' ' + yy + 'H' + (x + bw - r) + 'Q' + (x + bw) + ' ' + yy + ' ' + (x + bw) + ' ' + (yy + r) + 'V' + (H - B) + 'Z"/>' : '') +
      (i % 2 === 0 || n < 8 ? '<text x="' + (x + bw / 2) + '" y="' + (H - 8) + '" text-anchor="middle">' + esc(lbl) + '</text>' : '') + '</g>';
  }).join('');
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" role="group" aria-label="Daily sales, last 14 days">' + g + '<line class="axis" x1="' + L + '" x2="' + W + '" y1="' + (H - B) + '" y2="' + (H - B) + '"/>' + bars + '</svg>';
}
function salesTable(series) {
  return '<div class="scroll"><table class="tbl"><thead><tr><th>Date</th><th class="num">Orders</th><th class="num">Sales</th></tr></thead><tbody>' +
    series.map(d => '<tr><td>' + dOnly(d.day) + '</td><td class="num">' + d.orders + '</td><td class="num">' + inr(d.sales) + '</td></tr>').join('') + '</tbody></table></div>';
}
const VIEWS = {};
VIEWS.overview = async () => {
  const o = await api('overview'), k = o.kpis;
  const total = o.statusBreakdown.reduce((s, x) => s + x.n, 0) || 1;
  const week = o.series.slice(-7).reduce((s, d) => s + d.sales, 0);
  const kpi = (l, v, s) => '<div class="kpi"><div class="l">' + l + '</div><div class="v">' + v + '</div><div class="s">' + s + '</div></div>';
  return '<div class="kpis">' +
    kpi('Orders today', k.orders_today, 'Sales ' + inr(k.sales_today)) +
    kpi('Open orders', k.open_orders, 'New, confirmed or on the way') +
    kpi('Sales · 30 days', inr(k.sales_30d), k.online_paid_30d + ' paid online') +
    kpi('Deliveries today', k.due_today, 'Morning Pass runs') +
    kpi('Active passes', k.active_passes, k.pending_passes + ' awaiting approval') +
    kpi('Customers', k.customers, '+' + k.new_customers_7d + ' this week') +
    kpi('Partner shops', k.active_shops ?? 0, (k.pending_shops ?? 0) + ' awaiting approval · ' + (k.partner_orders_today ?? 0) + ' orders today') +
    kpi('Partner sales · 30 days', inr(k.partner_sales_30d), inr(k.platform_fees_30d) + ' platform fees earned') +
    kpi('Failed sign-ins · 24h', k.failed_logins_24h, k.failed_logins_24h > 10 ? 'Unusually high' : 'Normal') + '</div>' +
    '<div class="grid2"><section class="panel"><div class="panel-head"><div><h2>Daily sales</h2><p class="sub">Last 14 days · ' + inr(week) + ' in the past 7 days</p></div>' +
    '<div class="seg" role="group" aria-label="View"><button data-chartview="chart" aria-pressed="true">Chart</button><button data-chartview="table" aria-pressed="false">Table</button></div></div>' +
    '<div class="chart" id="chart">' + salesChart(o.series) + '<div class="tip" hidden></div></div><div id="chart-table" hidden>' + salesTable(o.series) + '</div></section>' +
    '<section class="panel"><h2>Orders by status</h2><p class="sub">All time</p><div class="bars">' + (o.statusBreakdown.length ? o.statusBreakdown.map(s => '<div class="row"><span>' + badge(s.status) + '</span><div class="track"><div class="fill" style="width:' + Math.round(s.n / total * 100) + '%"></div></div><strong>' + s.n + '</strong></div>').join('') : '<p class="empty">No orders yet.</p>') + '</div>' +
    (o.payments30d.length ? '<h2 style="margin-top:18px">Online payments · 30 days</h2><div class="bars">' + o.payments30d.map(s => '<div class="row"><span>' + badge(s.status) + '</span><div class="track"><div class="fill" style="width:' + Math.round(s.n / Math.max(1, o.payments30d.reduce((a, b) => a + b.n, 0)) * 100) + '%"></div></div><strong>' + s.n + '</strong></div>').join('') + '</div>' : '') + '</section></div>' +
    '<div class="grid3"><section class="panel"><h2>Recent orders</h2><p class="sub"><button class="linkbtn" data-view="orders">View all →</button></p><ul class="list">' +
    (o.recentOrders.map(r => '<li><div><strong>' + esc(r.order_no) + '</strong><small>' + esc(r.customer_name) + ' · ' + dt(r.created_at) + '</small></div><div style="text-align:right">' + inr(r.total) + '<small>' + badge(r.status) + '</small></div></li>').join('') || '<li class="empty">No orders yet.</li>') + '</ul></section>' +
    '<section class="panel"><h2>Low stock</h2><p class="sub">Active products with 5 or fewer left</p><ul class="list">' +
    (o.lowStock.map(r => '<li><div>' + esc(r.name_en) + '<small>' + esc(r.kind) + '</small></div><strong>' + r.stock + ' left</strong></li>').join('') || '<li class="empty">Everything is stocked.</li>') + '</ul></section>' +
    '<section class="panel"><h2>Recent sign-ins</h2><p class="sub"><button class="linkbtn" data-view="logs">All logs →</button></p><ul class="list">' +
    (o.recentAuth.map(r => '<li><div>' + esc(r.name || r.phone || 'Unknown') + '<small>' + dt(r.created_at) + '</small></div>' + badge(r.event) + '</li>').join('') || '<li class="empty">No activity yet.</li>') + '</ul></section></div>';
};

/* ---------- Partner shops ---------- */
const SHOP_STATES = ['pending', 'active', 'suspended', 'rejected'];
VIEWS.shops = async () => {
  const f = filt('shops');
  const r = await api('shops', { query: { status: f.status || '', q: f.q || '' } });
  const chip = (v, label) => '<button class="btn small' + ((f.status || '') === v ? ' primary' : '') + '" data-shopfilter="' + v + '">' + label + '</button>';
  const actions = s => {
    if (s.is_house) return '<small>Your own shop</small>';
    const b = (to, label, cls = '') => '<button class="btn small ' + cls + '" data-shop="' + s.id + '" data-to="' + to + '" data-name="' + esc(s.name) + '" data-live="' + Number(s.live_products) + '" data-fee="' + Number(s.commission_pct) + '">' + label + '</button>';
    return '<div class="row">' + (s.status !== 'active' ? b('active', s.status === 'pending' ? 'Approve' : 'Reactivate', 'primary') : '') +
      (s.status === 'active' ? b('suspended', 'Suspend', 'danger') : '') + (s.status === 'pending' ? b('rejected', 'Reject', 'danger') : '') + '</div>';
  };
  return '<div class="toolbar">' + chip('', 'All') + SHOP_STATES.map(v => chip(v, pretty(v))).join('') +
    '<input id="f-q" placeholder="Search shop name, web name, phone" value="' + esc(f.q || '') + '"><button class="btn" data-apply="shops">Search</button></div>' +
    '<p class="sub">Partner shops list their own products and deliver their own orders. Approve a shop to publish it at /shops. The platform fee is a percentage of each delivered order\'s item subtotal.</p>' +
    '<section class="panel scroll">' + (r.shops.length ? '<table class="tbl"><thead><tr><th>Shop</th><th>Delivery</th><th>30 days</th><th>Platform fee</th><th>Status</th></tr></thead><tbody>' +
      r.shops.map(s => '<tr><td><strong>' + esc(s.name) + '</strong>' + (s.is_house ? '' : '<small><a href="/shops/?s=' + encodeURIComponent(s.slug) + '" target="_blank" rel="noopener">/shops/?s=' + esc(s.slug) + '</a></small>') +
        (s.owner_name ? '<small>👤 ' + esc(s.owner_name) + ' · <a href="tel:' + esc(s.owner_phone) + '">' + esc(s.owner_phone) + '</a>' + (s.owner_email ? ' · ' + esc(s.owner_email) : '') + '</small>' : '') +
        (s.address ? '<small>' + esc(s.address) + '</small>' : '') + '<small>Since ' + dt(s.created_at) + '</small></td>' +
        '<td>' + (s.is_house ? '<small>Store settings</small>' : '<small>Pincodes: ' + esc((s.delivery_pincodes || []).join(', ')) + '</small><small>Min ' + inr(s.min_order) + ' · fee ' + inr(s.delivery_fee) + (Number(s.free_delivery_min) ? ' · free over ' + inr(s.free_delivery_min) : '') + '</small>' + (s.delivery_note ? '<small>' + esc(s.delivery_note) + '</small>' : '')) + '</td>' +
        '<td>' + s.orders_30d + ' order' + (Number(s.orders_30d) === 1 ? '' : 's') + '<small>' + inr(s.sales_30d) + ' sales</small><small>' + s.live_products + ' of ' + s.products + ' products live</small>' +
        '<small><button class="linkbtn" data-shoporders="' + s.id + '">View orders →</button></small>' +
        (s.is_house ? '' : '<div class="row" style="margin-top:6px"><button class="btn small" data-shopstock="' + s.id + '">📦 Products & stock</button><button class="btn small" data-shopedit="' + s.id + '">✏️ Edit details</button></div>') + '</td>' +
        '<td>' + (s.is_house ? '—' : '<div class="row"><input type="number" min="0" max="50" step="0.5" style="width:80px" data-feeinput="' + s.id + '" value="' + Number(s.commission_pct) + '" aria-label="Platform fee percent">%<button class="btn small" data-fee="' + s.id + '">Save</button></div><small>' + inr(s.commission_30d) + ' earned (delivered)</small>') + '</td>' +
        '<td>' + badge(s.status) + (s.status_note ? '<small>' + esc(s.status_note) + '</small>' : '') + actions(s) + '</td></tr>').join('') + '</tbody></table>'
      : '<p class="empty">No shops match. Sellers register at /seller.</p>') + '</section>';
};

const SHOP_KINDS = [['vegetable', '🥬 Vegetables'], ['dairy', '🥛 Dairy'], ['eggs', '🥚 Eggs'], ['chicken', '🍗 Chicken'], ['mutton', '🍖 Mutton'], ['grocery', '🛒 Grocery'], ['other', '📦 Other']];
async function partnerShop(sid) {
  const r = await api('shops');
  state.shopList = r.shops.filter(x => !x.is_house);
  const s = state.shopList.find(x => x.id === sid);
  if (!s) throw Error('Shop not found.');
  return s;
}
const shopHeader = s => '<div class="toolbar"><button class="btn small" data-view="shops">← All shops</button><strong>🏪 ' + esc(s.name) + '</strong> ' + badge(s.status) +
  '<span class="sub">Owner ' + esc(s.owner_name || '—') + ' · ' + esc(s.owner_phone || '') + '</span>' +
  '<button class="btn small" data-shopstock="' + s.id + '">📦 Products & stock</button><button class="btn small" data-shopedit="' + s.id + '">✏️ Edit details</button><button class="btn small" data-shoporders="' + s.id + '">🧺 Orders</button></div>';
// Super admin: any partner shop's inventory, with the same tools the seller has.
VIEWS.shopstock = async () => {
  const f = filt('shopstock'), s = await partnerShop(f.shop);
  const r = await api('products', { query: { shop: s.id, stock: f.stock || '' } }), m = r.summary;
  const chip = (v, label, n) => '<button class="btn small' + ((f.stock || '') === v ? ' primary' : '') + '" data-stockfilter="' + v + '">' + label + (n === undefined ? '' : ' · ' + n) + '</button>';
  return shopHeader(s) +
    '<div class="kpis"><div class="kpi"><div class="l">Products</div><div class="v">' + m.total + '</div><div class="s">' + m.live + ' on sale</div></div>' +
    '<div class="kpi"><div class="l">Low stock</div><div class="v">' + m.low + '</div><div class="s">5 or fewer left</div></div><div class="kpi"><div class="l">Out of stock</div><div class="v">' + m.out + '</div><div class="s">' + m.off + ' switched off</div></div>' +
    '<div class="kpi"><div class="l">Stock value</div><div class="v">' + inr(m.stock_value) + '</div><div class="s">Price × stock, on sale</div></div></div>' +
    '<div class="toolbar">' + chip('', 'All', m.total) + chip('low', 'Low stock', m.low) + chip('out', 'Out of stock', m.out) + chip('off', 'Off sale', m.off) + '</div>' +
    '<section class="panel scroll"><table class="tbl"><thead><tr><th>Product</th><th>Price (₹)</th><th>Stock</th><th>Add / remove</th><th>On sale</th><th></th></tr></thead><tbody>' +
    (r.products.map(p => '<tr data-prow="' + p.id + '"><td>' + esc(p.emoji) + ' <strong>' + esc(p.name_en) + '</strong><small>' + esc(p.category) + ' · ' + esc(p.pack_size || p.unit) + '</small></td>' +
      '<td><input class="inl" type="number" min="0" step="0.5" value="' + esc(p.price) + '" data-f="price" aria-label="Price"></td>' +
      '<td><input class="inl sm" type="number" min="0" step="1" value="' + p.stock + '" data-f="stock" aria-label="Stock">' + (p.stock === 0 ? '<small class="err">Out</small>' : p.stock <= 5 ? '<small>Low</small>' : '') + '</td>' +
      '<td><div class="row"><input class="inl sm" type="number" step="1" placeholder="+10" data-delta="' + p.id + '" aria-label="Units to add or remove"><button class="btn small" data-adjust="' + p.id + '">Apply</button></div></td>' +
      '<td><label class="check"><input type="checkbox" data-f="active"' + (p.active ? ' checked' : '') + '> ' + (p.active ? 'On' : 'Off') + '</label></td>' +
      '<td><button class="btn small primary" data-save="' + p.id + '">Save</button></td></tr>').join('') || '<tr><td colspan="6" class="empty">No products' + (f.stock ? ' in this filter' : '') + '.</td></tr>') + '</tbody></table></section>' +
    '<section class="panel"><h2>Add a product to ' + esc(s.name) + '</h2><form id="new-product" class="form-row"><input type="hidden" name="shopId" value="' + s.id + '">' +
    '<label>Type<select name="kind">' + SHOP_KINDS.map(([k, n]) => '<option value="' + k + '"' + (k === 'grocery' ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>' +
    '<label>Name (English)<input name="name_en" required maxlength="120"></label><label>Name (Bengali)<input name="name_bn" maxlength="120"></label><label>Category<input name="category" maxlength="80"></label>' +
    '<label>Unit<select name="unit">' + unitOptions('pack') + '</select></label><label>Pack size<input name="pack_size" maxlength="40" placeholder="1 kg"></label>' +
    '<label>Price (₹)<input name="price" type="number" min="0" step="0.5" required></label><label>Stock<input name="stock" type="number" min="0" value="0"></label><label>Emoji<input name="emoji" maxlength="8" value="🛒"></label>' +
    '<label class="check"><input type="checkbox" name="active" checked> On sale now</label><button class="btn primary" type="submit">Add product</button></form></section>';
};
// Super admin: correct a partner shop's details and delivery rules.
VIEWS.shopedit = async () => {
  const s = await partnerShop(filt('shopedit').shop);
  const v = k => esc(s[k] ?? '');
  return shopHeader(s) + '<section class="panel"><h2>Shop details</h2><p class="sub">Changes are live immediately and logged. Web name: <strong>' + esc(s.slug) + '</strong> (fixed).</p>' +
    '<form id="shop-edit" class="form-row" data-id="' + s.id + '">' +
    '<label>Shop name<input name="name" required maxlength="80" value="' + v('name') + '"></label><label>Shop phone<input name="phone" required inputmode="numeric" maxlength="10" value="' + v('phone') + '"></label>' +
    '<label>Address<input name="address" required maxlength="300" value="' + v('address') + '"></label><label>About<input name="description" maxlength="500" value="' + v('description') + '"></label>' +
    '<label>Delivery pincodes<input name="deliveryPincodes" required value="' + esc((s.delivery_pincodes || []).join(', ')) + '"></label>' +
    '<label>Minimum order (₹)<input name="minOrder" type="number" min="0" value="' + Number(s.min_order) + '"></label><label>Delivery fee (₹)<input name="deliveryFee" type="number" min="0" value="' + Number(s.delivery_fee) + '"></label>' +
    '<label>Free delivery from (₹, 0 = never)<input name="freeDeliveryMin" type="number" min="0" value="' + Number(s.free_delivery_min) + '"></label>' +
    '<label>Delivery note<input name="deliveryNote" maxlength="200" value="' + v('delivery_note') + '"></label><button class="btn primary" type="submit">Save shop details</button></form></section>';
};

/* ---------- Orders ---------- */
const ORDER_STATUSES = ['new', 'confirmed', 'out_for_delivery', 'delivered', 'cancelled'];
const filt = (name, extra = {}) => ({ ...(state.page[name] || {}), ...extra });
async function shopOptions() {
  if (!state.shopList) state.shopList = (await api('shops')).shops.filter(x => !x.is_house);
  return state.shopList;
}
VIEWS.orders = async () => {
  const f = filt('orders'), off = f.offset || 0;
  const partners = await shopOptions();
  const shopPick = '<select id="f-shop" aria-label="Shop"><option value="">Sokal Bela orders</option><option value="all"' + (f.shop === 'all' ? ' selected' : '') + '>All shops</option>' +
    partners.map(x => '<option value="' + x.id + '"' + (f.shop === x.id ? ' selected' : '') + '>🏪 ' + esc(x.name) + '</option>').join('') + '</select>';
  const r = await api('orders', { query: { status: f.status || '', payment: f.payment || '', q: f.q || '', date: f.date || '', gift: f.gift || '', shop: f.shop || '', offset: off } });
  const opt = (arr, cur) => arr.map(v => '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + pretty(v) + '</option>').join('');
  return '<div class="toolbar"><input id="f-q" placeholder="Search order, phone, name" value="' + esc(f.q || '') + '"><select id="f-status"><option value="">All statuses</option>' + opt(ORDER_STATUSES, f.status) + '</select>' +
    '<select id="f-payment"><option value="">Any payment</option>' + opt(['unpaid', 'pending', 'paid', 'failed'], f.payment) + '</select><input id="f-date" type="date" aria-label="Delivery date" value="' + esc(f.date || '') + '"><select id="f-gift" aria-label="Gift filter"><option value="">All orders</option><option value="1"' + (f.gift ? ' selected' : '') + '>🎁 Surprise gifts</option></select>' + shopPick + '<button class="btn" data-apply="orders">Filter</button>' + (f.shop && f.shop !== '' ? '<span class="badge amber">' + (f.shop === 'all' ? 'Includes partner shops' : 'Partner shop: they deliver') + '</span>' : '') + '<span class="sub">' + r.total + ' order' + (Number(r.total) === 1 ? '' : 's') + '</span></div>' +
    '<section class="panel scroll">' + (r.orders.length ? '<table class="tbl"><thead><tr><th>Order</th><th>Customer</th><th>Items</th><th class="num">Total</th><th>Payment</th><th>Status</th></tr></thead><tbody>' +
      r.orders.map(o => '<tr><td><strong>' + esc(o.order_no) + '</strong>' + (o.shop_id && o.shop_id !== '1' ? '<small>🏪 ' + esc(o.shop_name) + ' · shop delivers</small>' : '') + '<small>' + dt(o.created_at) + '</small><small>' + esc(o.delivery_slot) + '</small>' + scheduleHtml(o) + '</td>' +
        '<td>' + esc(o.customer_name) + '<small><a href="tel:' + esc(o.phone) + '">' + esc(o.phone) + '</a></small><small>' + esc(o.address) + ', ' + esc(o.pincode) + '</small>' + (o.notes ? '<small>📝 ' + esc(o.notes) + '</small>' : '') + '</td>' +
        '<td>' + o.items.map(i => esc(i.name) + ' × ' + i.qty).join('<br>') + '</td><td class="num"><strong>' + inr(o.total) + '</strong>' + (Number(o.delivery_fee) ? '<small>incl. ' + inr(o.delivery_fee) + ' delivery</small>' : '') + '</td>' +
        '<td>' + badge(o.payment_status) + '<small>' + (o.payment_method === 'online' ? 'Online · Cashfree' : 'Cash / UPI') + '</small>' +
        (o.payment_method === 'cod' && o.status !== 'cancelled' ? '<div class="row" style="margin-top:6px"><button class="btn small" data-act="order-payment" data-id="' + o.id + '" data-pay="' + (o.payment_status === 'paid' ? 'unpaid' : 'paid') + '">' + (o.payment_status === 'paid' ? 'Mark unpaid' : 'Mark paid') + '</button></div>' : '') + '</td>' +
        '<td><select data-order-status="' + o.id + '" aria-label="Order status">' + opt(ORDER_STATUSES, o.status) + '</select></td></tr>').join('') + '</tbody></table>' : '<p class="empty">No orders match.</p>') + '</section>' + pager('orders', off, r.orders.length);
};
function pager(name, off, n) { return '<div class="pager">' + (off > 0 ? '<button class="btn" data-page="' + name + '" data-off="' + Math.max(0, off - 50) + '">← Newer</button>' : '') + (n === 50 ? '<button class="btn" data-page="' + name + '" data-off="' + (off + 50) + '">Older →</button>' : '') + '</div>'; }

/* ---------- Passes & deliveries ---------- */
const itemsHtml = items => items.map(i => '<li>' + esc(i.name) + (i.pack ? ' · ' + esc(i.pack) : '') + ' × ' + i.qty + ' <small>(' + (Number(i.price) > 0 ? inr(i.price) : 'no price') + ')</small></li>').join('');
VIEWS.passes = async () => {
  const f = filt('passes');
  const r = await api('subscriptions', { query: { status: f.status || '', offset: f.offset || 0 } });
  const tabs = ['', 'pending', 'active', 'paused', 'cancelled'];
  return '<div class="toolbar"><div class="seg">' + tabs.map(t => '<button data-passfilter="' + t + '" aria-pressed="' + ((f.status || '') === t) + '">' + (t ? pretty(t) : 'All') + '</button>').join('') + '</div></div>' +
    (r.subscriptions.length ? '<div class="cards">' + r.subscriptions.map(s => '<article class="card"><header><div><strong>' + esc(s.sub_code) + '</strong><small style="display:block;color:var(--muted)">' + dt(s.created_at) + '</small></div>' + badge(s.status) + '</header>' +
      '<p style="margin:8px 0 0"><strong>' + esc(s.customer_name) + '</strong> · <a href="tel:' + esc(s.phone) + '">' + esc(s.phone) + '</a><br><small style="color:var(--muted)">' + esc(s.address) + ', ' + esc(s.pincode) + '</small></p>' +
      '<ul class="items">' + itemsHtml(s.items) + '</ul><p style="margin:0;color:var(--ink2)">' + esc(freqText(s)) + ' · ' + esc(s.slot.replace('-', '–')) + ' · from ' + dOnly(s.start_date) + (s.paused_until ? ' · paused to ' + dOnly(s.paused_until) : '') + '<br>' + (s.paid_until ? 'Paid until ' + dOnly(s.paid_until) : 'Not prepaid') + '</p>' + (s.notes ? '<p style="margin:6px 0 0">📝 ' + esc(s.notes) + '</p>' : '') +
      '<div class="acts">' + (s.status === 'pending' ? '<button class="btn small primary" data-sub="' + s.id + '" data-to="active">Approve</button>' : '') +
      (s.status === 'active' ? '<button class="btn small" data-subpause="' + s.id + '">Pause…</button>' : '') + (s.status === 'paused' ? '<button class="btn small" data-sub="' + s.id + '" data-to="active">Resume</button>' : '') +
      (s.status !== 'cancelled' ? '<button class="btn small danger" data-sub="' + s.id + '" data-to="cancelled" data-confirm="Cancel pass ' + esc(s.sub_code) + '?">Cancel</button>' : '') + '</div></article>').join('') + '</div>' : '<p class="empty">No passes here.</p>');
};
VIEWS.deliveries = async () => {
  const r = await api('deliveries');
  const bySlot = {};
  r.deliveries.forEach(d => (bySlot[d.slot] ||= []).push(d));
  const done = r.deliveries.filter(d => d.delivered).length;
  const scheduled = '<section class="panel scroll"><h2>Scheduled orders</h2><p class="sub">Dated orders not yet delivered: overdue and the next 14 days</p>' +
    (r.scheduled.length ? '<table class="tbl"><thead><tr><th>Delivery</th><th>Customer</th><th>Items</th><th class="num">Total</th><th>Status</th></tr></thead><tbody>' +
      r.scheduled.map(o => '<tr><td><strong>' + dOnly(o.delivery_date) + '</strong>' + (o.delivery_date < r.date ? ' <span class="badge red">Overdue</span>' : o.delivery_date === r.date ? ' <span class="badge amber">Today</span>' : '') + '<small>' + esc(o.delivery_slot) + '</small><small>' + esc(o.order_no) + '</small></td>' +
        '<td>' + esc(o.customer_name) + '<small><a href="tel:' + esc(o.phone) + '">' + esc(o.phone) + '</a></small>' + (o.is_surprise_gift ? '' : '<small>' + esc(o.address) + ', ' + esc(o.pincode) + '</small>') + scheduleHtml(o) + '</td>' +
        '<td>' + o.items.map(i => esc(i.name) + ' × ' + i.qty).join('<br>') + '</td><td class="num">' + inr(o.total) + '<small>' + esc(o.payment_status) + '</small></td><td>' + badge(o.status) + '</td></tr>').join('') + '</tbody></table>' : '<p class="empty">No dated orders waiting.</p>') + '</section>';
  return scheduled + '<h2>Morning Pass run</h2><p class="sub">' + dOnly(r.date) + ' · ' + done + ' of ' + r.deliveries.length + ' delivered</p>' +
    (r.deliveries.length ? Object.keys(bySlot).sort().map(slot => '<section class="panel"><h2>' + esc(slot.replace('-', '–')) + '</h2><div class="scroll"><table class="tbl"><thead><tr><th>Done</th><th>Customer</th><th>Items</th><th class="num">Amount</th><th>Billing</th></tr></thead><tbody>' +
      bySlot[slot].map(d => '<tr><td><label class="check"><input type="checkbox" data-deliver="' + d.id + '"' + (d.delivered ? ' checked' : '') + ' aria-label="Delivered"></label></td>' +
        '<td><strong>' + esc(d.customer_name) + '</strong><small><a href="tel:' + esc(d.phone) + '">' + esc(d.phone) + '</a></small><small>' + esc(d.address) + ', ' + esc(d.pincode) + '</small>' + (d.notes ? '<small>📝 ' + esc(d.notes) + '</small>' : '') + '</td>' +
        '<td><ul class="items" style="margin:0;padding:0;list-style:none">' + itemsHtml(d.items) + '</ul></td><td class="num">' + inr(d.per_delivery) + '</td><td>' + (d.paid ? badge('paid') : '<span class="badge amber">Collect on delivery</span>') + '</td></tr>').join('') + '</tbody></table></div></section>').join('') : '<div class="panel"><p class="empty">No Morning Pass deliveries are due today.</p></div>');
};

/* ---------- Products ---------- */
const unitOptions = current => UNITS.map(u => '<option' + (u === current ? ' selected' : '') + '>' + u + '</option>').join('');
VIEWS.products = async () => {
  const f = filt('products'), kind = f.kind || 'vegetable';
  const r = await api('products', { query: { kind } });
  const meta = KINDS.find(k => k[0] === kind);
  const editing = r.products.find(p => p.id === f.edit);
  const field = (name, label, value, max) => '<label>' + label + '<input name="' + name + '" maxlength="' + max + '" value="' + esc(value) + '"' + (name.startsWith('name_') ? ' required' : '') + '></label>';
  const editor = editing ? '<section class="panel"><h2>Edit ' + esc(editing.name_en) + '</h2><form id="edit-product" class="form-row" data-id="' + editing.id + '">' +
    field('name_en', 'Name (English)', editing.name_en, 120) + field('name_bn', 'Name (Bengali)', editing.name_bn, 120) + field('category', 'Category', editing.category, 80) +
    '<label>Unit<select name="unit">' + unitOptions(editing.unit) + '</select></label>' + field('pack_size', 'Pack size', editing.pack_size, 40) + field('emoji', 'Emoji', editing.emoji, 8) +
    '<label>Image URL (https)<input name="imageUrl" maxlength="500" value="' + esc(editing.image_url) + '"></label>' +
    '<button class="btn primary" type="submit">Save details</button><button class="btn" type="button" data-edit="">Cancel</button></form></section>' : '';
  const groupOf = k => ['vegetable'].includes(k) ? 'vegetable' : k === 'cake' ? 'cake' : 'pass';
  const group = groupOf(kind);
  const groups = [['vegetable', '🥬 Vegetables'], ['pass', '🌅 Morning Pass'], ['cake', '🎂 Cakes']];
  const groupBar = '<div class="seg" role="group" aria-label="Section">' + groups.map(([g, n]) => '<button data-kind="' + (g === 'pass' ? (group === 'pass' ? kind : 'dairy') : g) + '" aria-pressed="' + (group === g) + '">' + n + '</button>').join('') + '</div>';
  const subBar = group === 'pass' ? '<div class="seg kinds" role="group" aria-label="Morning Pass items">' + KINDS.filter(k => groupOf(k[0]) === 'pass').map(([k, n]) => '<button data-kind="' + k + '" aria-pressed="' + (kind === k) + '">' + n + '</button>').join('') + '</div>' : '';
  return '<div class="toolbar">' + groupBar + subBar + '</div><p class="sub">Set a price above ₹0 to switch a product on. Customers only see active products.</p>' + editor +
    '<section class="panel scroll"><table class="tbl"><thead><tr><th>Product</th><th>Price (₹)</th><th>Stock</th><th>Active</th><th></th></tr></thead><tbody>' +
    (r.products.map(p => '<tr data-prow="' + p.id + '"><td>' + esc(p.emoji) + ' <strong>' + esc(p.name_en) + '</strong> <span lang="bn">' + esc(p.name_bn) + '</span><small>' + esc(p.category) + ' · per ' + esc(p.pack_size || p.unit) + '</small></td>' +
      '<td><input class="inl" type="number" min="0" step="0.5" value="' + esc(p.price) + '" data-f="price" aria-label="Price"></td><td><input class="inl sm" type="number" min="0" step="1" value="' + p.stock + '" data-f="stock" aria-label="Stock"></td>' +
      '<td><label class="check"><input type="checkbox" data-f="active"' + (p.active ? ' checked' : '') + '> ' + (p.active ? 'On' : 'Off') + '</label></td><td><button class="btn small primary" data-save="' + p.id + '">Save</button> <button class="btn small" data-edit="' + p.id + '">Edit</button></td></tr>').join('') || '<tr><td colspan="5" class="empty">No products.</td></tr>') + '</tbody></table></section>' +
    '<section class="panel"><h2>Add a product</h2><p class="sub">Adds to ' + esc(meta[1]) + '</p><form id="new-product" class="form-row"><input type="hidden" name="kind" value="' + kind + '">' +
    '<label>Name (English)<input name="name_en" required maxlength="120"></label><label>Name (Bengali)<input name="name_bn" maxlength="120"></label><label>Category<input name="category" maxlength="80"></label>' +
    '<label>Unit<select name="unit">' + unitOptions(meta[2]) + '</select></label><label>Pack size<input name="pack_size" maxlength="40" placeholder="500 g"></label>' +
    '<label>Price (₹)<input name="price" type="number" min="0" step="0.5" required></label><label>Stock<input name="stock" type="number" min="0" value="' + (kind === 'newspaper' ? 9999 : 0) + '"></label><label>Emoji<input name="emoji" maxlength="8" value="' + meta[3] + '"></label>' +
    '<label class="check"><input type="checkbox" name="active"> Active now</label><button class="btn primary" type="submit">Add product</button></form></section>';
};

/* ---------- Gatepass ---------- */
VIEWS.gatepass = async () => {
  const f = filt('gatepass'), r = await api('gatepasses', { query: { q: f.q || '', offset: f.offset || 0 } }), cfg = r.config;
  const state = m => m.has_gatepass ? badge('active') : m.last_status === 'revoked' ? '<span class="badge red">Revoked</span>' : m.expires_on && m.expires_on < r.today ? '<span class="badge grey">Expired</span>' : '<span class="badge grey">None</span>';
  return '<section class="panel"><h2>Gatepass rules</h2><p class="sub">When required, customers need an active Gatepass to place orders or request a Morning Pass. Online payment is currently ' + (r.online ? 'ON.' : 'OFF: customers are asked to pay by UPI/cash and you activate them here.') + '</p>' +
    '<form id="gatepass-form" class="form-row"><label class="check"><input type="checkbox" name="required"' + (cfg.required ? ' checked' : '') + '> Require Gatepass</label>' +
    '<label>Fee (₹)<input name="fee" type="number" min="1" max="100000" step="1" value="' + cfg.fee + '" required></label><label>Valid for (days)<input name="days" type="number" min="1" max="366" step="1" value="' + cfg.days + '" required></label>' +
    '<button class="btn primary" type="submit">Save rules</button></form></section>' +
    '<div class="toolbar"><input id="f-q" placeholder="Search name or phone" value="' + esc(f.q || '') + '"><button class="btn" data-apply="gatepass">Search</button></div>' +
    '<section class="panel scroll"><table class="tbl"><thead><tr><th>Customer</th><th>Gatepass</th><th>Expires</th><th>Last payment</th><th></th></tr></thead><tbody>' +
    (r.members.map(m => '<tr><td><strong>' + esc(m.name) + '</strong><small><a href="tel:' + esc(m.phone) + '">' + esc(m.phone) + '</a></small></td><td>' + state(m) + '</td><td>' + (m.expires_on ? dOnly(m.expires_on) : '—') + '</td>' +
      '<td>' + (m.payment_status ? badge(m.payment_status) + '<small>' + (m.source === 'admin' ? 'Set by admin' : 'Online') + '</small>' : '—') + '</td>' +
      '<td><div class="row"><button class="btn small primary" data-grant="' + m.id + '" data-payment="paid" data-name="' + esc(m.name) + '">' + (m.has_gatepass ? 'Renew' : 'Activate') + ' · ₹' + cfg.fee + ' received</button>' +
      '<button class="btn small" data-grant="' + m.id + '" data-payment="waived" data-name="' + esc(m.name) + '">Free</button>' +
      (m.has_gatepass ? '<button class="btn small danger" data-revoke="' + m.id + '" data-name="' + esc(m.name) + '">Revoke</button>' : '') + '</div></td></tr>').join('') || '<tr><td colspan="5" class="empty">No customers yet.</td></tr>') + '</tbody></table></section>' + pager('gatepass', f.offset || 0, r.members.length);
};

/* ---------- Customers, payments, logs ---------- */
VIEWS.customers = async () => {
  const f = filt('customers'), r = await api('users', { query: { q: f.q || '', offset: f.offset || 0 } });
  return '<div class="toolbar"><input id="f-q" placeholder="Search name or phone" value="' + esc(f.q || '') + '"><button class="btn" data-apply="customers">Search</button></div><section class="panel scroll"><table class="tbl"><thead><tr><th>Customer</th><th>Joined</th><th>Last sign-in</th><th class="num">Orders</th><th class="num">Passes</th><th>Status</th><th></th></tr></thead><tbody>' +
    (r.users.map(u => '<tr><td><strong>' + esc(u.name) + '</strong> ' + (u.role === 'admin' ? '<span class="badge blue">Admin</span>' : '') + '<small><a href="tel:' + esc(u.phone) + '">' + esc(u.phone) + '</a>' + (u.email ? ' · ' + esc(u.email) : '') + '</small></td><td>' + dt(u.created_at) + '</td><td>' + dt(u.last_login_at) + '</td><td class="num">' + u.orders + '</td><td class="num">' + u.passes + '</td><td>' + badge(u.status) + '</td><td>' +
      (u.role === 'customer' && u.status === 'active' ? '<button class="btn small" data-reset="' + u.id + '" data-name="' + esc(u.name) + '" data-phone="' + esc(u.phone) + '">Reset password</button> ' : '') + (u.role === 'customer' ? '<button class="btn small' + (u.status === 'active' ? ' danger' : '') + '" data-user="' + u.id + '" data-to="' + (u.status === 'active' ? 'blocked' : 'active') + '">' + (u.status === 'active' ? 'Block' : 'Unblock') + '</button>' : '') + '</td></tr>').join('') || '<tr><td colspan="7" class="empty">No customers yet.</td></tr>') + '</tbody></table></section>' + pager('customers', f.offset || 0, r.users.length);
};
VIEWS.payments = async () => {
  const r = await api('payments', { query: { offset: filt('payments').offset || 0 } });
  return '<section class="panel scroll"><table class="tbl"><thead><tr><th>Reference</th><th>For</th><th>Customer</th><th class="num">Amount</th><th>Status</th><th>Created</th><th>Paid</th></tr></thead><tbody>' +
    (r.payments.map(p => '<tr><td><small style="color:var(--ink)">' + esc(p.payment_ref) + '</small>' + (p.cf_payment_id ? '<small>Cashfree #' + esc(p.cf_payment_id) + '</small>' : '') + '</td><td>' + esc(p.order_no || p.sub_code || (p.gatepass_id ? 'Gatepass' : '—')) + (p.covers_until ? '<small>covers to ' + dOnly(p.covers_until) + '</small>' : '') + '</td><td>' + esc(p.customer || '—') + '</td><td class="num">' + inr(p.amount) + '</td><td>' + badge(p.status) + '</td><td>' + dt(p.created_at) + '</td><td>' + dt(p.paid_at) + '</td></tr>').join('') || '<tr><td colspan="7" class="empty">No online payments yet.</td></tr>') + '</tbody></table></section>' + pager('payments', filt('payments').offset || 0, r.payments.length);
};
VIEWS.logs = async () => {
  const f = filt('logs'), r = await api('logs', { query: { event: f.event || '', q: f.q || '', offset: f.offset || 0 } });
  const ev = ['signup', 'login_success', 'login_failed', 'login_blocked', 'logout', 'password_changed', 'admin_action'];
  return '<div class="toolbar"><input id="f-q" placeholder="Search phone" value="' + esc(f.q || '') + '"><select id="f-event"><option value="">All events</option>' + ev.map(e => '<option value="' + e + '"' + (f.event === e ? ' selected' : '') + '>' + pretty(e) + '</option>').join('') + '</select><button class="btn" data-apply="logs">Filter</button></div>' +
    '<section class="panel scroll"><table class="tbl"><thead><tr><th>When</th><th>Event</th><th>Who</th><th>Detail</th><th>Device</th></tr></thead><tbody>' +
    (r.logs.map(l => '<tr><td>' + dt(l.created_at) + '</td><td>' + badge(l.event) + '</td><td>' + esc(l.name || '—') + '<small>' + esc(l.phone) + '</small></td><td>' + esc(l.detail) + '</td><td><small>' + esc(l.user_agent.slice(0, 60)) + '</small><small>ref ' + esc(l.ip_ref) + '</small></td></tr>').join('') || '<tr><td colspan="5" class="empty">No events.</td></tr>') + '</tbody></table></section>' + pager('logs', f.offset || 0, r.logs.length);
};

/* ---------- events ---------- */
function bindView() {
  const chart = $('chart');
  if (chart) {
    const tip = chart.querySelector('.tip');
    const show = g => { const r = g.getBoundingClientRect(), c = chart.getBoundingClientRect(); tip.textContent = g.dataset.tip; tip.style.left = (r.left + r.width / 2 - c.left) + 'px'; tip.style.top = (r.top - c.top + 20) + 'px'; tip.hidden = false; };
    chart.querySelectorAll('.col').forEach(g => { g.addEventListener('mouseenter', () => show(g)); g.addEventListener('focus', () => show(g)); g.addEventListener('mouseleave', () => tip.hidden = true); g.addEventListener('blur', () => tip.hidden = true); });
  }
}
document.addEventListener('click', async e => {
  const t = e.target;
  const nav = t.closest('[data-view]'); if (nav) { state.view = nav.dataset.view; location.hash = state.view; $('side').classList.remove('open'); return render(); }
  if (t.closest('#menu')) return $('side').classList.toggle('open');
  if (t.closest('#refresh')) return render();
  if (t.closest('#logout')) { try { await auth('logout'); } catch { /* ignore */ } state.admin = null; return showLogin(); }
  const cv = t.closest('[data-chartview]');
  if (cv) { const tbl = cv.dataset.chartview === 'table'; $('chart').hidden = tbl; $('chart-table').hidden = !tbl; cv.parentElement.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === cv))); return; }
  const ap = t.closest('[data-apply]');
  if (ap) { const v = ap.dataset.apply; state.page[v] = { q: $('f-q')?.value.trim(), status: $('f-status')?.value, payment: $('f-payment')?.value, event: $('f-event')?.value, date: $('f-date')?.value, gift: $('f-gift')?.value, shop: v === 'orders' ? $('f-shop')?.value : undefined }; return render(); }
  const pg = t.closest('[data-page]'); if (pg) { state.page[pg.dataset.page] = filt(pg.dataset.page, { offset: Number(pg.dataset.off) }); return render(); }
  const ss = t.closest('[data-shopstock]'); if (ss) { state.page.shopstock = { shop: ss.dataset.shopstock }; state.view = 'shopstock'; return render(); }
  const se = t.closest('[data-shopedit]'); if (se) { state.page.shopedit = { shop: se.dataset.shopedit }; state.view = 'shopedit'; return render(); }
  const stf = t.closest('[data-stockfilter]'); if (stf) { state.page.shopstock = filt('shopstock', { stock: stf.dataset.stockfilter }); return render(); }
  const adj = t.closest('[data-adjust]');
  if (adj) {
    const n = Number(document.querySelector('[data-delta="' + adj.dataset.adjust + '"]').value);
    if (!Number.isInteger(n) || n === 0) return toast('Enter a whole number like 10 or -3.', true);
    return act('stock-adjust', { id: adj.dataset.adjust, delta: n }, (n > 0 ? 'Added ' + n : 'Removed ' + -n) + ' units');
  }
  const sf = t.closest('[data-shopfilter]'); if (sf) { state.page.shops = { status: sf.dataset.shopfilter }; return render(); }
  const so = t.closest('[data-shoporders]'); if (so) { state.page.orders = { shop: so.dataset.shoporders }; state.view = 'orders'; location.hash = 'orders'; return render(); }
  const sh = t.closest('[data-shop]');
  if (sh) {
    state.shopList = null;
    const to = sh.dataset.to;
    if (to === 'active') {
      // Point out what the shop is still missing before it goes public.
      const warn = [];
      if (sh.dataset.live === '0') warn.push('• It has no products on sale yet, so it will not appear in the shop list until it adds some.');
      if (sh.dataset.fee === '0') warn.push('• Its platform fee is 0%, so Sokal Bela earns nothing from its orders. Set the fee first if you want one.');
      if (!confirm('Publish ' + sh.dataset.name + '? Customers will be able to order from it.' + (warn.length ? '\n\n' + warn.join('\n') : ''))) return; return act('shop-status', { id: sh.dataset.shop, status: to }, 'Shop is live'); }
    const note = prompt((to === 'suspended' ? 'Suspend ' : 'Reject ') + sh.dataset.name + '. Reason the shop owner will see:');
    if (note && note.trim()) return act('shop-status', { id: sh.dataset.shop, status: to, note: note.trim() }, 'Shop updated');
    return;
  }
  const fe = t.closest('[data-fee]'); if (fe) return act('shop-commission', { id: fe.dataset.fee, commissionPct: Number(document.querySelector('[data-feeinput="' + fe.dataset.fee + '"]').value) }, 'Platform fee saved');
  const pf = t.closest('[data-passfilter]'); if (pf) { state.page.passes = { status: pf.dataset.passfilter }; return render(); }
  const kd = t.closest('[data-kind]'); if (kd) { state.page.products = { kind: kd.dataset.kind }; return render(); }
  const op = t.closest('[data-act="order-payment"]'); if (op) return act('order-payment', { id: op.dataset.id, paymentStatus: op.dataset.pay }, 'Payment updated');
  const sub = t.closest('[data-sub]');
  if (sub) { if (sub.dataset.confirm && !confirm(sub.dataset.confirm)) return; return act('subscription-status', { id: sub.dataset.sub, status: sub.dataset.to }, 'Pass updated'); }
  const sp = t.closest('[data-subpause]');
  if (sp) { const until = prompt('Pause until which date? (YYYY-MM-DD)'); if (until) return act('subscription-status', { id: sp.dataset.subpause, status: 'paused', pausedUntil: until.trim() }, 'Pass paused'); return; }
  const rs = t.closest('[data-reset]');
  if (rs) {
    if (!confirm('Create a one-time reset link for ' + rs.dataset.name + '? Any earlier link stops working.')) return;
    try {
      const r = await api('reset-link', { method: 'POST', body: { id: rs.dataset.reset } });
      const link = location.origin + '/#reset=' + r.token;
      const text = 'Hello ' + r.name + ', use this link to choose a new Sokal Bela password. It works once and expires in ' + r.minutes / 60 + ' hours: ' + link;
      const box = document.createElement('dialog'); box.className = 'reset-box';
      box.innerHTML = '<h3>Reset link for ' + esc(r.name) + '</h3><p>Send this link to the customer privately. It works once and expires in ' + (r.minutes / 60) + ' hours. It will not be shown again.</p><textarea readonly rows="4" style="width:100%">' + esc(link) + '</textarea><p><a class="btn primary" target="_blank" rel="noopener noreferrer" href="https://wa.me/' + '91' + esc(r.phone) + '?text=' + encodeURIComponent(text) + '">Send on WhatsApp</a> <button class="btn" data-copy>Copy link</button> <button class="btn" data-close>Close</button></p>';
      document.body.appendChild(box); box.showModal();
      box.onclick = async ev => {
        if (ev.target.closest('[data-copy]')) { try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch { box.querySelector('textarea').select(); toast('Select and copy the link', true); } }
        if (ev.target.closest('[data-close]')) { box.close(); box.remove(); }
      };
    } catch (e) { toast(e.message, true); }
    return;
  }
  const us = t.closest('[data-user]'); if (us) { if (us.dataset.to === 'blocked' && !confirm('Block this customer? They will be signed out.')) return; return act('user-status', { id: us.dataset.user, status: us.dataset.to }, 'Customer updated'); }
  const ed = t.closest('[data-edit]'); if (ed) { state.page.products = filt('products', { edit: ed.dataset.edit }); return render(); }
  const gr = t.closest('[data-grant]');
  if (gr) { if (!confirm((gr.dataset.payment === 'paid' ? 'Fee received. Activate or extend the Gatepass for ' : 'Give a free Gatepass to ') + gr.dataset.name + '?')) return; return act('gatepass-grant', { userId: gr.dataset.grant, payment: gr.dataset.payment }, 'Gatepass updated'); }
  const rv = t.closest('[data-revoke]'); if (rv) { if (!confirm('Revoke the Gatepass of ' + rv.dataset.name + '? This does not refund any money.')) return; return act('gatepass-revoke', { userId: rv.dataset.revoke }, 'Gatepass revoked'); }
  const sv = t.closest('[data-save]');
  if (sv) {
    const row = document.querySelector('[data-prow="' + sv.dataset.save + '"]'), q = f => row.querySelector('[data-f="' + f + '"]');
    return act('product-save', { id: sv.dataset.save, price: q('price').value, stock: q('stock').value, active: q('active').checked }, 'Product saved');
  }
});
document.addEventListener('change', e => {
  const os = e.target.closest('[data-order-status]');
  if (os) { if (os.value === 'cancelled' && !confirm('Cancel this order? Reserved stock will be returned.')) return render(); act('order-status', { id: os.dataset.orderStatus, status: os.value }, 'Order updated'); }
  const dv = e.target.closest('[data-deliver]'); if (dv) act('deliver', { id: dv.dataset.deliver, delivered: dv.checked }, dv.checked ? 'Marked delivered' : 'Delivery unmarked');
});
document.addEventListener('submit', async e => {
  if (e.target.id === 'login-form') {
    e.preventDefault(); const f = e.target, err = $('login-error'); err.textContent = '';
    try {
      const r = await auth('login', Object.fromEntries(new FormData(f)));
      if (r.user.role !== 'admin') { await auth('logout'); err.textContent = 'This account is not an administrator.'; return; }
      state.admin = r.user; showApp(); render();
    } catch (x) { err.textContent = x.message; }
  }
  if (e.target.id === 'edit-product') {
    e.preventDefault();
    const pid = e.target.dataset.id, row = document.querySelector('[data-prow="' + pid + '"]'), q = f => row.querySelector('[data-f="' + f + '"]');
    const body = { ...Object.fromEntries(new FormData(e.target)), id: pid, price: q('price').value, stock: q('stock').value, active: q('active').checked };
    state.page.products = filt('products', { edit: '' });
    act('product-save', body, 'Product updated');
  }
  if (e.target.id === 'gatepass-form') {
    e.preventDefault();
    const f = e.target.elements, required = f.required.checked;
    if (required && !confirm('Require a Gatepass? Customers without an active one will not be able to order.')) return;
    act('gatepass-settings', { required, fee: Number(f.fee.value), days: Number(f.days.value) }, 'Gatepass rules saved');
  }
  if (e.target.id === 'shop-edit') {
    e.preventDefault();
    state.shopList = null;
    act('shop-save', { ...Object.fromEntries(new FormData(e.target)), id: e.target.dataset.id }, 'Shop details saved');
  }
  if (e.target.id === 'new-product') {
    e.preventDefault(); const v = Object.fromEntries(new FormData(e.target)); v.active = e.target.elements.active.checked;
    act('product-create', v, 'Product added');
  }
});
window.addEventListener('keydown', e => { if (e.key === 'Escape') $('side').classList.remove('open'); });
boot();
