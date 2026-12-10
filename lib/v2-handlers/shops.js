'use strict';
// Public marketplace directory.
// GET /api/v2/shops               -> active partner shops (optionally ?pincode=731224)
// GET /api/v2/shops?slug=x        -> one active shop's public profile
const c=require('../neon-core');
const shops=require('../shops');
module.exports=async(req,res)=>{
 if(!c.allow(req,res,'GET'))return;
 try{
  const slug=c.clean(req.query?.slug,40).toLowerCase();
  if(slug){
   const shop=await shops.bySlug(c.db(),slug);
   if(!shop||shop.status!=='active'||shop.is_house)throw c.bad('Shop not found.','NOT_FOUND',404);
   return c.respond(res,200,{ok:true,shop:shops.publicShop(shop)});
  }
  const pincode=c.clean(req.query?.pincode,6);
  if(pincode&&!/^[0-9]{6}$/.test(pincode))throw c.bad('Enter a valid six-digit pincode.');
  const r=await c.db().query(
   "SELECT "+shops.SHOP_FIELDS+",(SELECT COUNT(*)::int FROM products p WHERE p.shop_id=s.id AND p.active AND p.price>0) AS product_count "+
   "FROM shops s WHERE s.status='active' AND NOT s.is_house AND ($1::text='' OR $1=ANY(s.delivery_pincodes)) "+
   "ORDER BY s.approved_at DESC NULLS LAST,s.id LIMIT 200",[pincode]);
  return c.respond(res,200,{ok:true,shops:r.rows.filter(s=>s.product_count>0).map(s=>({...shops.publicShop(s),productCount:s.product_count}))});
 }catch(e){return c.fail(res,e);}
};
