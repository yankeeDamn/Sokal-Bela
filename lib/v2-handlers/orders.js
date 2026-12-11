'use strict';
const crypto=require('node:crypto');
const c=require('../neon-core');
const a=require('../auth-core');
const pay=require('../payments-core');
const alerts=require('../order-alerts');
const gatepass=require('../gatepass');
const schedule=require('../schedule');
const shops=require('../shops');
const whatsapp=require('../whatsapp');
function cents(n) { return Math.round(Number(n)*100); }
module.exports=async(req,res)=>{
 if(!c.allow(req,res,'POST'))return;
 let client;
 try{
  c.validateHoneypot(req.body);
  const b=req.body;
  const name=c.required(b.customerName,120,'Name'),phone=c.phone(b.phone),
   address=c.required(b.address,500,'Address'),pincode=c.pin(b.pincode),notes=c.clean(b.notes,500);
  const gift=b.isSurpriseGift===true?schedule.gift(b.giftDetails):null;
  const dates=gift?[gift.deliveryDate]:schedule.deliveryDates(b.deliverySchedule);
  const slot=gift?gift.timeSlot:c.required(b.deliverySlot,80,'Delivery time');
  const count=dates?dates.length:1;
  if(!Array.isArray(b.items)||b.items.length<1||b.items.length>40)throw c.bad('Cart must contain 1 to 40 items.');
  const basket=new Map();
  for(const item of b.items){
   if(!item || !/^[1-9][0-9]{0,14}$/.test(String(item.productId)))throw c.bad('Invalid product in cart.');
   if(!Number.isInteger(item.qty)||item.qty<1||item.qty>50)throw c.bad('Quantity must be between 1 and 50.');
   const id=String(item.productId);
   basket.set(id,(basket.get(id)||0)+item.qty);
   if(basket.get(id)>50)throw c.bad('Maximum 50 units per product.');
  }
  const method=b.paymentMethod===undefined?'cod':b.paymentMethod;
  if(!['cod','online'].includes(method))throw c.bad('Choose cash on delivery or online payment.');
  await c.enforceLimit(req,'orders',5,15);
  const user=await a.currentUser(req);
  await gatepass.assertAllowed(c.db(),user);
  if(method==='online'&&count>1)throw c.bad('Online payment covers one delivery. For several dates, pay cash or UPI on each delivery.');
  if(method==='online'&&!(await pay.onlineEnabled(c.db())))throw c.bad('Online payment is not available right now. Please choose cash on delivery.','PAYMENTS_DISABLED',409);
  client=await c.db().connect();
  await client.query('BEGIN');
  const ids=[...basket.keys()].sort((a,b)=>BigInt(a)<BigInt(b)?-1:BigInt(a)>BigInt(b)?1:0);
  const selected=await client.query("SELECT id::text,shop_id::text,kind,name_en,name_bn,unit,pack_size,price::text,stock,active FROM products WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE",[ids]);
  if(selected.rowCount!==ids.length)throw c.bad('Some products are no longer available. Please refresh the cart.','PRODUCT_UNAVAILABLE',409);
  // Each shop delivers its own orders, so one order belongs to exactly one shop.
  const shopIds=[...new Set(selected.rows.map(p=>p.shop_id))];
  if(shopIds.length!==1)throw c.bad('Your basket has items from different shops. Please order from one shop at a time.','MIXED_SHOPS',409);
  const shop=(await client.query('SELECT '+shops.SHOP_FIELDS+' FROM shops s WHERE s.id=$1 FOR SHARE',[shopIds[0]])).rows[0];
  if(!shop||shop.status!=='active')throw c.bad('This shop is not taking orders right now.','SHOP_UNAVAILABLE',409);
  if(!shop.is_house&&(await client.query("SELECT 1 FROM users WHERE id=$1 AND status='active'",[shop.owner_user_id])).rowCount!==1)
   throw c.bad('This shop is not taking orders right now.','SHOP_UNAVAILABLE',409);
  // Online payments settle into the platform account; partner shops collect on delivery.
  if(!shop.is_house&&method==='online')throw c.bad('This shop takes cash or UPI on delivery. Please choose cash on delivery.','PAYMENTS_DISABLED',409);
  const s=await shops.deliveryRules(client,shop);
  if(s.deliveryPincodes.length&&!s.deliveryPincodes.includes(gift?gift.recipientPincode:pincode))throw c.bad('Delivery is not available for this pincode. Please call or WhatsApp '+(shop.is_house?'us':'the shop')+'.','OUTSIDE_DELIVERY_AREA',422);
  let subtotal=0;
  const lines=[];
  for(const p of selected.rows){
   const qty=basket.get(p.id);
   if(!p.active||Number(p.price)<=0)throw c.bad(p.name_en+' is unavailable.','PRODUCT_UNAVAILABLE',409);
   if(p.stock<qty*count)throw c.bad('Only '+p.stock+' left of '+p.name_en+(count>1?' (you need '+(qty*count)+' for '+count+' dates)':'')+'.','STOCK_CHANGED',409);
   const unitCents=cents(p.price);
   subtotal+=unitCents*qty;
   lines.push({p,qty,lineCents:unitCents*qty});
  }
  if(subtotal<cents(s.minOrder))throw c.bad('Minimum order is ₹'+s.minOrder+'. Add ₹'+((cents(s.minOrder)-subtotal)/100).toFixed(2)+' more.','MIN_ORDER',422);
  if(gift&&!selected.rows.some(p=>p.kind==='cake'))throw c.bad('Add a cake to your cart to send a surprise gift.');
  // Cakes are only sold as surprise gifts for loved ones, and are sent on their own
  // because a gift goes to the recipient's address.
  const hasCake=selected.rows.some(p=>p.kind==='cake');
  if(hasCake&&!gift)throw c.bad('Cakes are sent as surprise gifts. Please enter who the cake is for.','GIFT_REQUIRED');
  if(hasCake&&selected.rows.some(p=>p.kind!=='cake'))throw c.bad('Cakes are sent on their own. Please order other items separately.','CAKE_ALONE');
  // Minimum order and delivery fee apply to each delivery.
  const delivery=subtotal>=cents(s.freeDeliveryMin)?0:cents(s.deliveryFee);
  const total=((subtotal+delivery)/100).toFixed(2);
  // The customer confirms the total they saw. If the shop changed a price or its
  // delivery charge in the meantime, stop and show the new total instead of charging it.
  // Required for partner shops; optional for older Sokal Bela clients.
  if(b.expectedTotal!==undefined||!shop.is_house){
   const seen=Number(b.expectedTotal);
   if(!Number.isFinite(seen)||Math.abs(cents(seen)-(subtotal+delivery)*count)>0)
    throw c.bad('Prices changed since you opened the shop. Please check the new total and place the order again.','PRICE_CHANGED',409);
  }
  const commission=shop.is_house?0:Math.round(subtotal*Number(shop.commission_pct)/100);
  const created=[];
  for(let n=0;n<count;n++){
   const date=dates?dates[n]:null;
   const orderNo='SB-'+new Date().toISOString().slice(0,10).replace(/-/g,'')+'-'+crypto.randomBytes(4).toString('hex').toUpperCase();
   const plan=dates?{type:'dates',dates,groupRef:created[0]?.orderNo||orderNo,sequence:n+1}:null;
   const ins=await client.query(
    "INSERT INTO orders (order_no,customer_name,phone,address,pincode,delivery_slot,notes,subtotal,delivery_fee,total,status,user_id,payment_method,payment_status,delivery_date,delivery_schedule,is_surprise_gift,gift_details,shop_id,commission_amount) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'new',$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id::text",
    [orderNo,name,phone,gift?gift.recipientAddress:address,gift?gift.recipientPincode:pincode,date?date+' · '+slot:slot,notes,
     (subtotal/100).toFixed(2),(delivery/100).toFixed(2),total,user?user.id:null,method,method==='online'?'pending':'unpaid',
     date,plan?JSON.stringify(plan):null,!!gift,gift?JSON.stringify({...gift,buyerAddress:address,buyerPincode:pincode}):null,shop.id,(commission/100).toFixed(2)]
   );
   const id=ins.rows[0].id;
   created.push({id,orderNo,date,total});
   for(const {p,qty,lineCents} of lines){
    await client.query("INSERT INTO order_items(order_id,product_id,name_snapshot,unit_snapshot,price_snapshot,qty,line_total) VALUES($1,$2,$3,$4,$5,$6,$7)",
     [id,p.id,p.name_en+(p.pack_size?' · '+p.pack_size:''),p.unit,p.price,qty,(lineCents/100).toFixed(2)]);
    await client.query("UPDATE products SET stock=stock-$1,updated_at=NOW() WHERE id=$2 AND stock >= $1",[qty,p.id]);
   }
   // Queue inside the same order transaction. Missing migration must never
   // roll back a customer's paid-or-payable order; deploy the migration first.
   await client.query('SAVEPOINT order_alert_queue');
   try {
    await client.query('INSERT INTO order_alerts(order_id) VALUES($1) ON CONFLICT DO NOTHING',[id]);
    await client.query('RELEASE SAVEPOINT order_alert_queue');
   }catch(alertError){
    await client.query('ROLLBACK TO SAVEPOINT order_alert_queue');
    await client.query('RELEASE SAVEPOINT order_alert_queue');
    console.error('Order alert queue unavailable:',/^[A-Z0-9_]{3,12}$/.test(alertError.code||'')?alertError.code:'QUEUE_ERROR');
   }
  }
  await client.query('COMMIT');
  const sum=v=>(v*count/100).toFixed(2),orderNo=created[0].orderNo;
  const result={ok:true,orderNo,subtotal:sum(subtotal),deliveryFee:sum(delivery),total:sum(subtotal+delivery),status:'new',paymentMethod:method};
  if(dates)Object.assign(result,{deliverySchedule:{type:'dates',dates},orders:created.map(o=>({orderNo:o.orderNo,date:o.date,total:o.total}))});
  if(gift)result.isSurpriseGift=true;
  if(!shop.is_house)result.shop={slug:shop.slug,name:shop.name,phone:shop.phone};
  if(method==='online'){
   // The order (and its stock reservation) is already saved. If the gateway is
   // down the shopper can retry from My Orders, so do not fail the whole order.
   try{Object.assign(result,{payment:await pay.startPayment(c.db(),req,{orderId:created[0].id,userId:user?user.id:null,amount:total,customer:{id:user?user.id:phone,phone,name},refPrefix:orderNo})});}
   catch(e){result.paymentError=e.message;}
  }
  // Notification delivery must not turn an already-committed order into an
  // apparent checkout failure. Failed alerts stay visible in the admin.
  const sent=await Promise.allSettled(created.map(o=>alerts.dispatch(o.id)));
  // WhatsApp is a separate, best-effort alert; it never affects the order or the email.
  await Promise.allSettled(created.map(o=>whatsapp.notify(o.id)));
  if(sent.some(x=>x.status==='rejected'))console.error('Order alert transport unavailable');
  return c.respond(res,201,result);
 }catch(e){if(client)await client.query('ROLLBACK').catch(()=>{});return c.fail(res,e);}
 finally{client?.release();}
};
