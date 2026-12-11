'use strict';
/* Public marketplace: shop directory, one shop's catalogue, and checkout.
   Prices, stock, delivery area and fees are always rechecked on the server. */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const state = { shop: null, products: [], cart: [] };
const cartKey = slug => 'sokal-bela-shop-cart-' + slug;

async function api(path) {
  const res = await fetch('/api/v2/' + path, { credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(Error(data.error || 'Could not load (' + res.status + ')'), { status: res.status });
  return data;
}
let toastTimer;
function toast(msg, bad = false) { const t = $('toast'); t.textContent = msg; t.className = bad ? 'bad' : ''; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, 4000); }
function readCart(slug) {
  try { const v = JSON.parse(localStorage.getItem(cartKey(slug)) || '[]'); return Array.isArray(v) ? v.filter(x => /^[1-9][0-9]{0,14}$/.test(String(x.id)) && Number.isInteger(x.qty) && x.qty > 0 && x.qty <= 50) : []; }
  catch { return []; }
}
function saveCart() {
  try { localStorage.setItem(cartKey(state.shop.slug), JSON.stringify(state.cart)); } catch { /* private mode: keep in memory */ }
  const n = state.cart.reduce((t, x) => t + x.qty, 0);
  $('badge').textContent = n; $('open-cart').hidden = n === 0;
}

/* ---------- directory ---------- */
async function showDirectory(pincode = '') {
  $('directory').hidden = false; $('shop').hidden = true; $('open-cart').hidden = true;
  document.title = 'Local shops · Sokal Bela';
  const list = $('shop-list');
  try {
    const r = await api('shops' + (pincode ? '?pincode=' + encodeURIComponent(pincode) : ''));
    list.innerHTML = r.shops.length ? r.shops.map(s => '<a class="card" href="/shops/?s=' + encodeURIComponent(s.slug) + '"><h3>🏪 ' + esc(s.name) + '</h3>' +
      (s.description ? '<p>' + esc(s.description) + '</p>' : '') + '<p class="small">' + esc(s.address) + '</p>' +
      '<div class="pills"><span class="pill">' + s.productCount + ' products</span><span class="pill">Min ' + money(s.minOrder) + '</span><span class="pill">' + (s.deliveryFee ? 'Delivery ' + money(s.deliveryFee) : 'Free delivery') + '</span></div>' +
      (s.deliveryNote ? '<p class="small">🚚 ' + esc(s.deliveryNote) + '</p>' : '') + '</a>').join('')
      : '<p class="muted">' + (pincode ? 'No shops deliver to ' + esc(pincode) + ' yet.' : 'No partner shops are open yet. Check back soon.') + '</p>';
  } catch (e) { list.innerHTML = '<p class="err">' + esc(e.message) + '</p>'; }
}

/* ---------- one shop ---------- */
async function showShop(slug) {
  $('directory').hidden = true; $('shop').hidden = false;
  try {
    const [s, p] = await Promise.all([api('shops?slug=' + encodeURIComponent(slug)), api('products?shop=' + encodeURIComponent(slug))]);
    state.shop = s.shop; state.products = p.products;
    const known = new Set(state.products.map(x => x.id));
    state.cart = readCart(slug).filter(x => known.has(String(x.id)));
    saveCart();
    document.title = s.shop.name + ' · Sokal Bela';
    const sh = s.shop;
    $('shop-head').innerHTML = '<h1>🏪 ' + esc(sh.name) + '</h1>' + (sh.description ? '<p>' + esc(sh.description) + '</p>' : '') +
      '<p class="small muted">' + esc(sh.address) + ' · <a href="tel:' + esc(sh.phone) + '">' + esc(sh.phone) + '</a></p>' +
      '<div class="pills"><span class="pill">Minimum order ' + money(sh.minOrder) + '</span><span class="pill">' + (sh.deliveryFee ? 'Delivery ' + money(sh.deliveryFee) + (sh.freeDeliveryMin ? ', free over ' + money(sh.freeDeliveryMin) : '') : 'Free delivery') + '</span>' +
      '<span class="pill">Delivers to ' + esc(sh.deliveryPincodes.join(', ')) + '</span></div>' + (sh.deliveryNote ? '<p class="small">🚚 ' + esc(sh.deliveryNote) + '</p>' : '');
    drawProducts();
  } catch (e) {
    $('shop-head').innerHTML = '<h1>Shop not available</h1><p>' + esc(e.status === 404 ? 'This shop is not open on Sokal Bela right now.' : e.message) + '</p>';
    $('products').innerHTML = '';
  }
}
async function refreshShop() {
  const [s, p] = await Promise.all([api('shops?slug=' + encodeURIComponent(state.shop.slug)), api('products?shop=' + encodeURIComponent(state.shop.slug))]);
  state.shop = s.shop; state.products = p.products;
  const known = new Map(state.products.map(x => [x.id, x]));
  state.cart = state.cart.filter(x => known.get(String(x.id))?.stock > 0).map(x => ({ ...x, qty: Math.min(x.qty, known.get(String(x.id)).stock) }));
  saveCart(); drawProducts();
}
// Fill name, phone and address from the signed-in account so returning customers just tap Place order.
let prefilled = false;
async function prefill() {
  if (prefilled) return; prefilled = true;
  try {
    const u = (await api('auth?action=me')).user; if (!u) return;
    const f = $('checkout'), put = (k, v) => { if (v && f.elements[k] && !f.elements[k].value) f.elements[k].value = v; };
    put('customerName', u.name); put('phone', u.phone); put('address', u.default_address); put('pincode', u.default_pincode);
  } catch { /* guests type their details */ }
}
function drawProducts() {
  const q = $('q').value.trim().toLowerCase();
  const list = state.products.filter(p => !q || (p.name_en + ' ' + p.name_bn + ' ' + p.category).toLowerCase().includes(q));
  $('products').innerHTML = list.length ? list.map(p => '<div class="card"><div class="emoji" aria-hidden="true">' + esc(p.emoji) + '</div><h3>' + esc(p.name_en) + '</h3>' +
    (p.name_bn && p.name_bn !== p.name_en ? '<p lang="bn">' + esc(p.name_bn) + '</p>' : '') + '<p class="small">' + esc(p.category) + (p.pack_size ? ' · ' + esc(p.pack_size) : '') + '</p>' +
    '<div class="price">' + money(p.price) + ' <span class="muted small">/ ' + esc(p.unit) + '</span></div>' +
    (p.stock > 0 ? '<div class="qty"><input type="number" min="1" max="' + Math.min(50, p.stock) + '" value="1" aria-label="Quantity of ' + esc(p.name_en) + '" data-qty="' + p.id + '"><button class="btn primary" data-add="' + p.id + '">Add</button></div>' : '<p class="err">Out of stock</p>') +
    '</div>').join('') : '<p class="muted">No products found.</p>';
}

/* ---------- basket ---------- */
const product = id => state.products.find(p => p.id === String(id));
function totals() {
  const s = state.shop, sub = state.cart.reduce((t, x) => t + Number(product(x.id)?.price || 0) * x.qty, 0);
  const fee = s.freeDeliveryMin && sub >= s.freeDeliveryMin ? 0 : s.deliveryFee;
  return { sub, fee, total: sub + fee, short: Math.max(0, s.minOrder - sub) };
}
function drawCart() {
  const lines = state.cart.map(x => ({ ...x, p: product(x.id) })).filter(x => x.p);
  $('cart-lines').innerHTML = lines.length ? lines.map(x => '<div class="line"><div>' + esc(x.p.name_en) + '<div class="muted small">' + money(x.p.price) + ' / ' + esc(x.p.unit) + '</div></div>' +
    '<input type="number" min="0" max="' + Math.min(50, x.p.stock) + '" value="' + x.qty + '" data-line="' + x.id + '" aria-label="Quantity"><strong>' + money(x.p.price * x.qty) + '</strong></div>').join('') : '<p class="muted">Your basket is empty.</p>';
  const t = totals();
  $('cart-totals').innerHTML = '<div><span>Items</span><span>' + money(t.sub) + '</span></div><div><span>Delivery</span><span>' + (t.fee ? money(t.fee) : 'Free') + '</span></div>' +
    '<div class="grand"><span>Total</span><span>' + money(t.total) + '</span></div>' + (t.short > 0 ? '<p class="err">Add ' + money(t.short) + ' more to reach the shop\'s minimum order.</p>' : '');
  $('place').disabled = !lines.length || t.short > 0;
  $('checkout').hidden = false; $('placed').hidden = true; $('checkout-error').textContent = '';
}

document.addEventListener('click', e => {
  const add = e.target.closest('[data-add]');
  if (add) {
    const id = add.dataset.add, p = product(id), n = Number(document.querySelector('[data-qty="' + id + '"]').value);
    if (!p || !Number.isInteger(n) || n < 1) return toast('Choose a quantity from 1 to 50.', true);
    const line = state.cart.find(x => x.id === id), qty = Math.min(50, p.stock, (line?.qty || 0) + n);
    if (line) line.qty = qty; else state.cart.push({ id, qty });
    saveCart(); return toast('Added ' + p.name_en + ' · tap 🧺 Basket to order');
  }
  if (e.target.closest('#open-cart')) { drawCart(); prefill(); $('cart').showModal(); }
});
document.addEventListener('change', e => {
  const l = e.target.closest('[data-line]');
  if (l) { const n = Math.floor(Number(l.value)); state.cart = state.cart.map(x => x.id === l.dataset.line ? { ...x, qty: Math.min(50, Math.max(0, n || 0)) } : x).filter(x => x.qty > 0); saveCart(); drawCart(); }
});
$('q').addEventListener('input', drawProducts);
$('pin-form').addEventListener('submit', e => { e.preventDefault(); const p = $('pin').value.trim(); $('pin-clear').hidden = !p; showDirectory(p); });
$('pin-clear').addEventListener('click', () => { $('pin').value = ''; $('pin-clear').hidden = true; showDirectory(); });
$('checkout').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, v = Object.fromEntries(new FormData(f)), err = $('checkout-error');
  err.textContent = ''; $('place').disabled = true;
  try {
    const res = await fetch('/api/v2/orders', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...v, paymentMethod: 'cod', expectedTotal: totals().total, items: state.cart.map(x => ({ productId: x.id, qty: x.qty })) }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (data.code === 'PRICE_CHANGED' || data.code === 'STOCK_CHANGED' || data.code === 'PRODUCT_UNAVAILABLE') {
        // Reload the shop's latest prices and stock, keep what the shopper typed, and show the new total.
        await refreshShop();
        drawCart(); Object.entries(v).forEach(([k, val]) => { if (f.elements[k]) f.elements[k].value = val; });
        throw Error((data.error || 'Prices changed.') + ' The basket now shows the latest prices.');
      }
      if (data.code === 'GATEPASS_REQUIRED') throw Error(data.error + ' Activate it from your account on the main store.');
      throw Error(data.error || 'Could not place the order.');
    }
    state.cart = []; saveCart();
    f.hidden = true; $('cart-lines').innerHTML = ''; $('cart-totals').innerHTML = '';
    $('placed').hidden = false;
    $('placed').innerHTML = '<div class="ok"><h3>✅ Order placed</h3><p>Order number <strong>' + esc(data.orderNo) + '</strong> · total ' + money(data.total) + '.</p>' +
      '<p>' + esc(state.shop.name) + ' will call or WhatsApp you to confirm and will deliver it. Pay cash or UPI on delivery.</p>' +
      '<p><a class="btn" href="https://wa.me/' + '91' + esc(state.shop.phone) + '?text=' + encodeURIComponent('Hello, I placed order ' + data.orderNo + ' on Sokal Bela.') + '" target="_blank" rel="noopener noreferrer">Message the shop on WhatsApp</a> <a class="btn" href="/#orders">My orders</a></p></div>';
  } catch (x) { err.textContent = x.message; $('place').disabled = false; }
});

const slug = new URLSearchParams(location.search).get('s');
if (slug && /^[a-z0-9-]{3,40}$/.test(slug)) showShop(slug); else showDirectory();
