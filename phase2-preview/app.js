'use strict';
/* ===== EDIT ME: READY BASKETS ONLY. Prices/stock/phone/settings are loaded from Neon.
   Do not put passwords, tokens or database URLs in this file. ===== */
const BASKETS=[
 {name:'Family Basket · পরিবার',items:[['Potato',2],['Onion',2],['Tomato',1],['Brinjal',1]]},
 {name:'Small Family · ছোট পরিবার',items:[['Potato',1],['Onion',1],['Tomato',1]]},
 {name:'Salad Pack · সালাদ',items:[['Cucumber',1],['Carrot',1],['Tomato',1]]}
];
const BASE='/api/v2',KEY='sokal-bela-pg-cart-v1', $=id=>document.getElementById(id);
const SHELF_KINDS=['newspaper','eggs','chicken','mutton','cake'];
const EMOJI={dairy:'🥛',newspaper:'📰',eggs:'🥚',chicken:'🍗',mutton:'🍖',cake:'🎂'};
const shelves={newspaper:[],eggs:[],chicken:[],mutton:[],cake:[]},shelfCategory={};
let products=[],dairyProducts=[],cart=[],category='All',settingsReady=false,shop={shopPhone:'',minOrder:0,freeDeliveryMin:1,radiusKm:0,deliveryFee:0,deliveryPincodes:[]};
const escapeHtml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=n=>'₹'+Number(n||0).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
// The number comes from shop settings; config/contact.mjs is the fallback.
const waNumber=()=>{const d=String(shop.shopPhone||'').replace(/\D/g,'');return d.length===10?'91'+d:d||window.SOKAL_CONTACT?.whatsappDigits||'';};
const wa=text=>'https://wa.me/'+waNumber()+'?text='+encodeURIComponent(text);
function flash(message,isError=false){const el=$('flash');el.textContent=message;el.className=isError?'error':'';el.hidden=false;clearTimeout(flash.timeout);flash.timeout=setTimeout(()=>el.hidden=true,6000);}
async function api(path,options={}){
 // Vercel's protected Preview deployment uses a same-origin authentication
 // cookie. Omitting credentials prevents the storefront from calling its own API.
 let response;
 try{
  response=await fetch(BASE+path,{...options,credentials:'same-origin',redirect:'follow',
   headers:options.body?{'Content-Type':'application/json'}:{}});
 }catch{throw Error('Could not connect to the store API. Check your connection.');}
 const type=response.headers.get('content-type')||'';
 const redirectedToLogin=response.redirected &&
   /(?:vercel\.com|vercel\.app)/i.test(new URL(response.url).hostname) &&
   !new URL(response.url).pathname.startsWith('/api/v2/');
 if(!type.includes('application/json')){
  if(redirectedToLogin||response.status===401||response.status===403)
   throw Error('Preview authentication required. Sign in to Vercel using this same Preview address, then reload.');
  throw Error('The store API returned a web page instead of JSON (HTTP '+response.status+'). Check Vercel Deployment Protection or Function Logs.');
 }
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw Error(data.error||'Store API error (HTTP '+response.status+').');
 return data;
}
function sanitizeCart(items){
 const map=new Map();
 if(!Array.isArray(items))return [];
 for(const item of items){
  if(!/^[1-9][0-9]{0,14}$/.test(String(item?.id)))continue;
  const id=String(item.id),qty=Math.max(1,Math.min(50,Math.floor(Number(item.qty)||1)));
  map.set(id,Math.min(50,(map.get(id)||0)+qty));
 }
 return [...map].map(([id,qty])=>({id,qty}));
}
function readCart(){try{return sanitizeCart(JSON.parse(localStorage.getItem(KEY)||'[]'));}catch{return [];}}
function persist(){cart=sanitizeCart(cart);try{localStorage.setItem(KEY,JSON.stringify(cart));}catch{/* storage may be blocked */}renderCart();}
const byId=id=>[...products,...dairyProducts,...Object.values(shelves).flat()].find(p=>String(p.id)===String(id));
const cartLines=()=>cart.map(c=>({...c,product:byId(c.id)})).filter(c=>c.product);
function addToCart(id,qty){
 const p=byId(id),n=Number(qty);
 if(!p||p.stock<1)return flash('Product is not currently available.',true);
 if(!Number.isInteger(n)||n<1||n>50)return flash('Quantity must be 1 to 50.',true);
 const cakeInCart=cart.some(x=>byId(x.id)?.kind==='cake'),otherInCart=cart.some(x=>byId(x.id)&&byId(x.id).kind!=='cake');
 if(p.kind==='cake'&&otherInCart)return flash('Cakes are sent as gifts on their own. Please order your groceries first, then send the cake.',true);
 if(p.kind!=='cake'&&cakeInCart)return flash('Your basket has a gift cake. Check out the cake first, then order other items.',true);
 const item=cart.find(x=>x.id===String(id)),newQty=Math.min(50,p.stock,(item?.qty||0)+n);
 if(item&&newQty<=item.qty)return flash('Your basket already has the most available for this item.',true);
 if(item)item.qty=newQty;else cart.push({id:String(id),qty:newQty});
 persist();flash('Added to basket · ঝুড়িতে যোগ হয়েছে');
}
function setQty(id,qty){
 const item=cart.find(x=>x.id===String(id));
 if(!item)return;
 const n=Number(qty);
 if(!Number.isInteger(n))return;
 if(n<=0){cart=cart.filter(x=>x.id!==String(id));persist();return;}
 item.qty=Math.min(50,byId(id)?.stock||n,n);persist();
}
const PASS_SHELVES=['dairy','newspaper','eggs','chicken','mutton'];
// Dairy, newspapers, eggs, chicken and mutton live inside the Morning Pass screen.
function passShelf(kind){
 if(!PASS_SHELVES.includes(kind))kind='dairy';
 document.querySelectorAll('.pass-shelf').forEach(node=>{node.hidden=node.id!=='shelf-'+kind;});
 document.querySelectorAll('[data-pass-shelf]').forEach(node=>{const on=node.dataset.passShelf===kind;node.classList.toggle('active',on);node.setAttribute('aria-pressed',String(on));});
}
function go(id){
 if(PASS_SHELVES.includes(id)){passShelf(id);id='pass';}
 if(id==='products'){go('vegetables');requestAnimationFrame(()=>$('products').scrollIntoView({behavior:'smooth'}));return;}
 if(id==='bulk'||id==='catering'){
  $('request-title').textContent=id==='bulk'?'🌾 Bulk Orders · পাইকারি অর্ডার':'🍽️ Catering Enquiry · ক্যাটারিং';
  if($('request-type').value!==id)$('request-result').innerHTML='';
  $('request-type').value=id;id='request';
 }
 const screen=$(id);if(!screen||!screen.classList.contains('screen'))return;
 document.querySelectorAll('.screen').forEach(node=>node.classList.toggle('active',node.id===id));
 document.querySelectorAll('.tab').forEach(node=>{const active=node.dataset.go===id;node.classList.toggle('active',active);node.setAttribute('aria-current',active?'page':'false');});
 if(id==='checkout'){
  const lines=cartLines();
  const unavailable=cart.some(x=>!byId(x.id)||byId(x.id).stock<x.qty);
  const count=lines.length;
  const total=lines.reduce((sum,line)=>sum+Math.round(Number(line.product.price)*100)*line.qty,0)/100;
  if(!settingsReady || unavailable || !count || count>40 || total<shop.minOrder){
   flash(!count?'Your cart is empty. Add an item first.':'Review your cart before checkout.',true);
   id='cart';
   document.querySelectorAll('.screen').forEach(node=>node.classList.toggle('active',node.id===id));
  }
 }
 if(id==='checkout'&&typeof planBlocksCheckout==='function'&&planBlocksCheckout()){
  id='cart';document.querySelectorAll('.screen').forEach(node=>node.classList.toggle('active',node.id===id));
 }
 const tab=document.querySelector('.tab.active');
 if(tab)tab.parentElement.scrollTo({left:tab.offsetLeft-(tab.parentElement.clientWidth-tab.offsetWidth)/2,behavior:'smooth'});
 if(id==='cart'||id==='checkout')renderCart();
 if(typeof onScreen==='function')onScreen(id);
 window.scrollTo({top:0,behavior:'auto'});
}
function renderProducts(){
 const q=$('search').value.toLowerCase().trim();
 const cats=['All',...new Set(products.map(p=>p.category))];
 $('categories').innerHTML=cats.map(c=>'<button type="button" class="chip'+(category===c?' active':'')+'" data-cat="'+escapeHtml(c)+'">'+escapeHtml(c)+'</button>').join('');
 const list=products.filter(p=>(category==='All'||p.category===category)&&[p.name_en,p.name_bn,p.category].some(x=>String(x||'').toLowerCase().includes(q)));
 $('item-count').textContent=list.length+(list.length===1?' item':' items');
 $('product-grid').innerHTML=list.length?list.map(p=>{
  const img=typeof p.image_url==='string'&&/^https:\/\//i.test(p.image_url);
  const picture=img?'<img src="'+escapeHtml(p.image_url)+'" alt="'+escapeHtml(p.name_en)+'" loading="lazy" onerror="this.nextElementSibling.hidden=false;this.remove();">':'';
  const emoji='<span class="emoji"'+(img?' hidden':'')+'>'+escapeHtml(p.emoji||'🥬')+'</span>';
  return '<article class="product"><div class="visual">'+picture+emoji+
   (p.stock<1?'<span class="stock-badge">Sold out</span>':p.stock<=5?'<span class="stock-badge">Only '+p.stock+' left</span>':'')+'</div>'+
   '<div class="info"><h3>'+escapeHtml(p.name_en)+' <span lang="bn">'+escapeHtml(p.name_bn)+'</span></h3><p>'+escapeHtml(p.category)+'</p><div class="price">'+money(p.price)+' / '+escapeHtml(p.unit)+'</div></div>'+
   '<div class="actions"><input type="number" min="1" max="50" value="1" aria-label="Quantity for '+escapeHtml(p.name_en)+'" data-qty="'+p.id+'" '+(p.stock<1?'disabled':'')+'>'+
   '<button class="button primary" data-add="'+p.id+'" '+(p.stock<1?'disabled':'')+'>Add · যোগ</button></div></article>';
 }).join(''):'<p>'+(products.length?'No items match your search. · কিছু পাওয়া যায়নি।':'Nothing is available here yet. Please check back soon.')+'</p>';
 $('bucket-product').innerHTML=products.filter(p=>p.stock>0).map(p=>'<option value="'+p.id+'">'+escapeHtml(p.name_en)+' · '+money(p.price)+'</option>').join('');
}
// Dairy, newspapers, eggs, chicken, mutton and cakes share one card grid with
// bilingual search and category chips.
function productCard(p,kind){
 const img=typeof p.image_url==='string'&&/^https:\/\//i.test(p.image_url);
 const picture=img?'<img src="'+escapeHtml(p.image_url)+'" alt="'+escapeHtml(p.name_en)+'" loading="lazy" onerror="this.nextElementSibling.hidden=false;this.remove();">':'';
 const off=p.stock<1?' disabled':'';
 return '<article class="product"><div class="visual">'+picture+'<span class="emoji"'+(img?' hidden':'')+'>'+escapeHtml(p.emoji||EMOJI[kind])+'</span>'+
  (p.stock<1?'<span class="stock-badge">Sold out</span>':'')+'</div>'+
  '<div class="info"><h3>'+escapeHtml(p.name_en)+' <span lang="bn">'+escapeHtml(p.name_bn)+'</span></h3>'+
  '<p>'+escapeHtml(p.pack_size||p.category)+'</p><div class="price">'+money(p.price)+' / '+escapeHtml(kind==='newspaper'?'copy':p.unit)+'</div>'+(kind==='newspaper'?'<p class="small">≈ '+money(Number(p.price)*30)+' for 30 days</p>':'')+'</div>'+
  '<div class="actions"><input type="number" min="1" max="50" value="1" data-qty="'+p.id+'" aria-label="Quantity for '+escapeHtml(p.name_en)+'"'+off+'>'+
  '<button class="button primary" data-add="'+p.id+'"'+off+'>'+(kind==='cake'?'Send this cake · পাঠান':'Add · যোগ')+'</button>'+
  (['dairy','newspaper','eggs'].includes(kind)&&p.stock>0?'<button type="button" class="button outline" data-pass-add="'+p.id+'">+ Morning Pass</button>':'')+'</div></article>';
}
function renderShelf(kind){
 const grid=$(kind+'-grid');if(!grid)return;
 const list=kind==='dairy'?dairyProducts.filter(p=>p.stock>0):shelves[kind];
 const cats=['All',...new Set(list.map(p=>p.category))];
 if(!cats.includes(shelfCategory[kind]))shelfCategory[kind]='All';
 const chips=$(kind+'-categories');
 if(chips)chips.innerHTML=cats.length>2?cats.map(c=>'<button type="button" class="chip'+(shelfCategory[kind]===c?' active':'')+'" data-shelf="'+kind+'" data-shelf-cat="'+escapeHtml(c)+'">'+escapeHtml(c)+'</button>').join(''):'';
 const q=String($(kind+'-search')?.value||'').toLowerCase().trim();
 const shown=list.filter(p=>(shelfCategory[kind]==='All'||p.category===shelfCategory[kind])&&[p.name_en,p.name_bn,p.category,p.pack_size].some(x=>String(x||'').toLowerCase().includes(q)));
 grid.innerHTML=shown.length?shown.map(p=>productCard(p,kind)).join(''):'<p>'+(list.length?'No items match your search.':kind==='newspaper'?'Newspaper delivery opens soon. The shop is setting up copy prices.':'Nothing is available here yet. Please check back soon.')+'</p>';
}
function renderDairy(){
 const available=dairyProducts.filter(p=>p.stock>0);
 renderShelf('dairy');

 if(!$('sub-product'))return;
 $('sub-product').innerHTML=available.map(p=>'<option value="'+p.id+'">'+escapeHtml(p.name_en)+' · '+escapeHtml(p.pack_size||p.unit)+' · '+money(p.price)+'</option>').join('');
 $('subscription-submit').disabled=!settingsReady||!available.length;
}
async function refreshShelves(){
 await Promise.all(SHELF_KINDS.filter(kind=>$(kind+'-grid')).map(async kind=>{
  try{shelves[kind]=(await api('/products?kind='+kind)).products||[];renderShelf(kind);}
  catch(e){$(kind+'-grid').textContent='Could not load: '+e.message;}
 }));
 renderCart();
}
async function subscribe(event){
 event.preventDefault();
 if(!settingsReady||!dairyProducts.length)return flash('Dairy subscriptions are not available yet.',true);
 const form=event.currentTarget,values=Object.fromEntries(new FormData(form));
 const qty=Number(values.qty);
 if(!Number.isInteger(qty)||qty<1||qty>50)return flash('Choose a valid quantity.',true);
 values.items=[{productId:values.productId,qty}];
 delete values.productId;delete values.qty;
 const btn=$('subscription-submit');btn.disabled=true;
 try{
  const data=await api('/subscriptions',{method:'POST',body:JSON.stringify(values)});
  $('subscription-result').textContent='Request saved: '+data.subscriptionCode+'. Status: pending. We will confirm your schedule and pricing by phone or WhatsApp.';
  form.reset();
 }catch(e){flash(e.message,true);}
 finally{btn.disabled=!settingsReady||!dairyProducts.length;}
}
async function refreshDairy(){
 const d=await api('/products?kind=dairy');dairyProducts=d.products||[];
 renderDairy();renderCart();
}
async function refreshKitchen(){
 const d=await api('/kitchen'),items=d.items||[];
 $('kitchen-grid').innerHTML=items.length?items.map(item=>{
  const img=typeof item.image_url==='string'&&/^https:\/\//i.test(item.image_url);
  const visual=img?'<img src="'+escapeHtml(item.image_url)+'" loading="lazy" alt="'+escapeHtml(item.title)+'" onerror="this.nextElementSibling.hidden=false;this.remove();"><span class="emoji" hidden>'+escapeHtml(item.emoji||'🍳')+'</span>':
   '<span class="emoji">'+escapeHtml(item.emoji||'🍳')+'</span>';
  return '<article class="product"><div class="visual">'+visual+'</div>'+
   '<div class="info"><h3>'+escapeHtml(item.title)+'</h3><p>'+escapeHtml(item.description||'')+'</p>'+
   (item.approx_price!==null&&item.approx_price!==undefined?'<p>Approx. '+money(item.approx_price)+' · confirm price on partner site</p>':'')+'</div>'+
   '<div class="actions"><a class="button primary" href="'+escapeHtml(item.affiliate_url)+'" target="_blank" rel="noopener noreferrer sponsored">View on '+escapeHtml(item.store==='amazon'?'Amazon':'Flipkart')+'</a></div></article>';
 }).join(''):'<p>No kitchen partner products are published yet.</p>';
}
function renderBaskets(){
 $('baskets').innerHTML=BASKETS.map((b,i)=>'<div class="basket"><div><strong>'+escapeHtml(b.name)+'</strong><small>'+b.items.map(x=>escapeHtml(x.join(' ×'))).join(', ')+'</small></div><button type="button" class="button outline" data-basket="'+i+'">Add</button></div>').join('');
}
function addBasket(index){
 const basket=BASKETS[index];if(!basket)return;
 if(cart.some(x=>byId(x.id)?.kind==='cake'))return flash('Your basket has a gift cake. Check out the cake first, then order other items.',true);
 let n=0;
 for(const [name,qty] of basket.items){
  const p=products.find(p=>p.name_en.toLowerCase()===name.toLowerCase()&&p.stock>0);if(!p)continue;
  const line=cart.find(c=>c.id===String(p.id));
  if(line)line.qty=Math.min(50,p.stock,line.qty+qty);else cart.push({id:String(p.id),qty:Math.min(p.stock,qty)});
  n++;
 }
 if(n){persist();flash(n+' available products added. Review cart.');}else flash('None of these basket products are currently available.',true);
}
function renderCart(){
 $('badge').textContent=cart.reduce((sum,x)=>sum+x.qty,0);
 // Never silently hide a saved cart line. Show unavailable stock explicitly,
 // including while the catalogue loads or after another order sells it out.
 const missing=cart.filter(x=>!byId(x.id));
 const soldOut=cart.filter(x=>byId(x.id)&&byId(x.id).stock<x.qty);
 const rows=cartLines().filter(x=>x.product.stock>=x.qty);
 const subtotalCents=rows.reduce((sum,x)=>sum+Math.round(Number(x.product.price)*100)*x.qty,0);
 const subtotal=subtotalCents/100,fee=subtotal>=shop.freeDeliveryMin?0:shop.deliveryFee;
 $('cart-lines').innerHTML=rows.length?rows.map(x=>'<div class="cart-line"><div><strong>'+escapeHtml(x.product.name_en)+' · '+escapeHtml(x.product.name_bn)+'</strong><small>'+money(x.product.price)+' / '+escapeHtml(x.product.pack_size||x.product.unit)+'</small><button type="button" class="text-button" data-remove="'+x.id+'">Remove</button></div><input type="number" min="0" max="50" value="'+x.qty+'" aria-label="Quantity" data-line="'+x.id+'"><strong>'+money(x.product.price*x.qty)+'</strong></div>').join(''):'<p>Your cart is empty.</p>';
 const unavailable=[...missing,...soldOut].map(x=>{
  const p=byId(x.id);
  const label=p?escapeHtml(p.name_en)+' · '+escapeHtml(p.name_bn):'Product #'+escapeHtml(x.id);
  const message=p?'Only '+p.stock+' remaining; requested '+x.qty+'.':'Unavailable or catalogue still loading.';
  return '<div class="cart-line"><div><strong>'+label+'</strong><small style="color:#a32922">'+escapeHtml(message)+'</small><button type="button" class="text-button" data-remove="'+escapeHtml(x.id)+'">Remove unavailable item</button></div></div>';
 }).join('');
 if(unavailable)$('cart-lines').insertAdjacentHTML('beforeend','<div role="alert" class="notice">Some items are unavailable. Please remove them or adjust their quantities before checkout.</div>'+unavailable);
 $('subtotal').textContent=money(subtotal);$('delivery-fee').textContent=money(rows.length?fee:0);$('grand-total').textContent=money(rows.length?subtotal+fee:0);
 $('free-progress').max=shop.freeDeliveryMin;$('free-progress').value=Math.min(subtotal,shop.freeDeliveryMin);
 $('progress-msg').textContent=!settingsReady?'Store settings are loading…':subtotal<shop.minOrder?'Add '+money(shop.minOrder-subtotal)+' for the minimum order.':
 subtotal<shop.freeDeliveryMin?'Minimum reached! Add '+money(shop.freeDeliveryMin-subtotal)+' for free delivery within '+shop.radiusKm+' km.':'Free delivery threshold reached (within '+shop.radiusKm+' km).';
 $('checkout-go').disabled=!settingsReady||!rows.length||!!missing.length||!!soldOut.length||subtotal<shop.minOrder;
 $('checkout-policy').textContent=settingsReady?'Minimum '+money(shop.minOrder)+' · Free delivery '+money(shop.freeDeliveryMin)+'+ within '+shop.radiusKm+' km. Pay on delivery or online.':'Loading store settings…';
 // Checkout shows the same estimated charges as the cart. The server
 // recalculates from database prices/settings when the order is submitted.
 $('checkout-subtotal').textContent=money(subtotal);
 $('checkout-delivery-fee').textContent=money(rows.length?fee:0);
 $('checkout-grand-total').textContent=money(rows.length?subtotal+fee:0);
 $('checkout-delivery-note').textContent=!settingsReady?'Delivery details are loading…':
  subtotal>=shop.freeDeliveryMin?'Free delivery for eligible addresses within '+shop.radiusKm+' km.':
  shop.deliveryFee>0?'Delivery fee is '+money(shop.deliveryFee)+' below '+money(shop.freeDeliveryMin)+'. Delivery availability is confirmed by phone or WhatsApp.':
  'No delivery fee is currently configured. Delivery availability is confirmed by phone or WhatsApp.';
 if(typeof renderDelivery==='function')renderDelivery(rows.length?subtotal+fee:0);
}
async function checkout(event){
 event.preventDefault();
 // Keep the form reference BEFORE awaiting the network response:
 // event.currentTarget may be null when async event dispatch has finished.
 const form=event.currentTarget;
 if(!settingsReady)return flash('Shop settings unavailable. Checkout is disabled.',true);
 const lines=cartLines();
 if(lines.length<1 || lines.length>40 || cart.length!==lines.length || lines.some(x=>x.product.stock<x.qty)){
  flash('Your cart includes unavailable or insufficient-stock items. Review your cart before checkout.',true);
  go('cart');
  return;
 }
 const subtotal=lines.reduce((sum,line)=>sum+Math.round(Number(line.product.price)*100)*line.qty,0)/100;
 if(subtotal<shop.minOrder){
  flash('Minimum order is '+money(shop.minOrder)+'. Please add more items.',true);
  go('cart');
  return;
 }
 const btn=$('place-order'),values=Object.fromEntries(new FormData(form));
 values.items=lines.map(x=>({productId:x.id,qty:x.qty}));
 // Adds delivery dates or surprise gift details; false means fix the form first.
 if(typeof checkoutExtras==='function'&&!checkoutExtras(values,lines))return;
 btn.disabled=true;btn.textContent='Saving order…';
 let savedOrder=null;
 try{
  savedOrder=await api('/orders',{method:'POST',body:JSON.stringify(values)});
 }catch(e){
  flash(e.message,true);
  await refresh().catch(()=>{});
  return;
 }finally{
  btn.disabled=false;
  btn.textContent='Confirm Order · অর্ডার করুন';
 }
 // From here the order is already committed. An unrelated UI or browser
 // storage failure must NEVER tell the shopper their order failed.
 const data=savedOrder;
 $('order-number').textContent=data.orderNo;
 $('success-total').textContent='Total: '+money(data.total);
 const rows=lines.map(x=>x.product.name_en+(x.product.pack_size?' ('+x.product.pack_size+')':'')+' × '+x.qty).join('\n');
 const gift=values.isSurpriseGift===true;
 const extras=typeof orderExtras==='function'?orderExtras(data,values):'';
 $('send-whatsapp').href=wa('Sokal Bela order '+data.orderNo+'\n'+rows+'\nTotal: ₹'+data.total+'\nName: '+values.customerName+'\nPhone: '+values.phone+'\nAddress: '+values.address+'\nPincode: '+values.pincode+(gift?'':'\nDelivery time: '+values.deliverySlot)+extras+'\nNotes: '+(values.notes||'-')+(data.payment?'\nPayment: online via Cashfree.':gift?'\nI will pay the shop by UPI. Please do not collect cash from the recipient.':'\nConfirm by WhatsApp, pay cash or UPI on delivery.'));
 // Show the saved order number first; then best-effort cleanup.
 go('success');
 try{
  localStorage.setItem('sokal-bela-pg-last-receipt-v1',
   JSON.stringify({orderNo:data.orderNo,total:data.total,createdAt:new Date().toISOString()}));
 }catch(e){console.warn('Receipt backup not saved');}
 try{
  cart=[];
  persist();
  form.reset();
  if(typeof afterOrder==='function')afterOrder();
 }catch(e){console.warn('Order confirmed; cart cleanup failed');}
 $('send-whatsapp').focus();
 if(data.payment&&typeof launchCashfree==='function')launchCashfree(data.payment).catch(e=>flash(e.message,true));
 else if(data.paymentError&&typeof onPaymentError==='function')onPaymentError(data.paymentError);
}
async function lookup(event){
 event.preventDefault();const f=new FormData(event.currentTarget);
 $('lookup-result').textContent='Checking…';
 try{const d=await api('/order-lookup?phone='+encodeURIComponent(f.get('phone'))+'&order_no='+encodeURIComponent(f.get('order_no')));
 $('lookup-result').textContent='Order '+d.order.order_no+' · '+d.order.status+' · '+money(d.order.total)+' · '+d.order.delivery_slot+(d.order.is_surprise_gift?' · 🎁 Surprise gift':'');}
 catch(e){$('lookup-result').textContent=e.message;}
}
async function enquiry(event){
 event.preventDefault();
 if(!settingsReady)return flash('Shop settings unavailable. Please retry later.',true);const form=event.currentTarget,values=Object.fromEntries(new FormData(form));
 values.items=[];const button=form.querySelector('button[type=submit]');
 if(!button){flash('Enquiry form is missing its submit button. Please reload the Preview.',true);return;}
 button.disabled=true;
 try{
  const r=await api('/requests',{method:'POST',body:JSON.stringify(values)});
  const message='Sokal Bela '+values.type+' request #'+r.requestId+'\nName: '+values.contactName+'\nPhone: '+values.phone+'\nAddress/venue: '+values.address+'\nEvent: '+(values.eventDate||'To confirm')+'\nGuests: '+(values.guestCount||'-')+'\nRequirements: '+values.notes;
  $('request-result').innerHTML='<p>Request saved. Send the details on WhatsApp:</p><a class="button whats" target="_blank" rel="noopener noreferrer" href="'+escapeHtml(wa(message))+'">Send on WhatsApp</a>';form.reset();
 }catch(e){flash(e.message,true);}finally{button.disabled=false;}
}
async function refresh(){
 const d=await api('/products?kind=vegetable');products=d.products||[];renderProducts();renderCart();
}
async function start(){
 cart=readCart();renderBaskets();renderCart();
 document.addEventListener('click',event=>{
  const nav=event.target.closest('[data-go]');if(nav){event.preventDefault();go(nav.dataset.go);return;}
  const shelfTab=event.target.closest('[data-pass-shelf]');if(shelfTab){passShelf(shelfTab.dataset.passShelf);return;}
  if(event.target.closest('[data-pass-jump]')){$('pass-builder')?.scrollIntoView({behavior:'smooth'});return;}
  const shelfChip=event.target.closest('[data-shelf-cat]');if(shelfChip){shelfCategory[shelfChip.dataset.shelf]=shelfChip.dataset.shelfCat;renderShelf(shelfChip.dataset.shelf);return;}
  const cat=event.target.closest('[data-cat]');if(cat){category=cat.dataset.cat;renderProducts();return;}
  const add=event.target.closest('[data-add]');if(add){addToCart(add.dataset.add,document.querySelector('[data-qty="'+add.dataset.add+'"]')?.value);return;}
  const basket=event.target.closest('[data-basket]');if(basket){addBasket(Number(basket.dataset.basket));return;}
  const rem=event.target.closest('[data-remove]');if(rem){setQty(rem.dataset.remove,0);}
 });
 document.addEventListener('change',event=>{if(event.target.matches('[data-line]')){if(event.target.value.trim()==='')renderCart();else setQty(event.target.dataset.line,event.target.value);}});
 $('search').addEventListener('input',renderProducts);
 document.addEventListener('input',event=>{const kind=event.target.dataset?.shelfSearch;if(kind)renderShelf(kind);});
 $('bucket-form').addEventListener('submit',event=>{event.preventDefault();addToCart($('bucket-product').value,Number($('bucket-qty').value));});
 $('checkout-form').addEventListener('submit',checkout);
 if($('subscription-form'))$('subscription-form').addEventListener('submit',subscribe);
 $('lookup-form').addEventListener('submit',lookup);
 $('request-form').addEventListener('submit',enquiry);
 try{
  const d=await api('/settings');shop={...shop,...d.settings};settingsReady=true;
  const formatTime=value=>{
   const [h,m]=String(value||'').split(':').map(Number);
   if(!Number.isInteger(h)||h<0||h>23)return '?';
   return ((h%12)||12)+(m?':'+String(m).padStart(2,'0'):'')+(h>=12?' PM':' AM');
  };
  const hours=shop.shopHours?formatTime(shop.shopHours.open)+'–'+formatTime(shop.shopHours.close):'';
  $('banner').textContent='🚚 Min '+money(shop.minOrder)+' · Free delivery '+money(shop.freeDeliveryMin)+'+ within '+shop.radiusKm+' km'+(hours?' · '+hours:'');
  $('floating-whatsapp').href=wa('Hello Sokal Bela, I would like to order vegetables.');renderCart();renderDairy();
 }catch(e){flash('Settings: '+e.message,true);$('banner').textContent='Store temporarily unavailable';}
 try{await refresh();}catch(e){$('product-grid').textContent='Could not load vegetables: '+e.message;flash(e.message,true);}
 try{await refreshDairy();}catch(e){$('dairy-grid').textContent='Could not load dairy: '+e.message;}
 await refreshShelves();
 try{await refreshKitchen();}catch(e){$('kitchen-grid').textContent='Could not load kitchen items: '+e.message;}
}
document.addEventListener('DOMContentLoaded',async()=>{await start();if(typeof initAccount==='function')initAccount();});
