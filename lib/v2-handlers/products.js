'use strict';
const c=require('../neon-core');
const {KINDS}=require('../catalog');
const shops=require('../shops');
// GET ?kind=vegetable            -> Sokal Bela's own products (unchanged storefront)
// GET ?shop=slug[&kind=grocery]   -> one partner shop's products
module.exports=async(req,res)=>{
 if(!c.allow(req,res,'GET'))return;
 try{
  const slug=c.clean(req.query?.shop,40).toLowerCase();
  const q=c.clean(req.query?.q,80);
  const search='%'+q.replace(/[\\%_]/g,'\\$&')+'%';
  let shopId=shops.HOUSE_ID,kind=c.clean(req.query?.kind,20);
  if(slug){
   const shop=await shops.bySlug(c.db(),slug);
   if(!shop||shop.status!=='active')throw c.bad('Shop not found.','NOT_FOUND',404);
   shopId=shop.id;
   if(kind&&!shops.SELLER_KINDS.includes(kind)&&!KINDS.includes(kind))throw c.bad('Invalid product type.');
  }else{
   kind=kind||'vegetable';
   if(!KINDS.includes(kind))throw c.bad('Invalid product type.');
  }
  const sql="SELECT id::text,name_en,name_bn,kind,category,unit,pack_size,price::text,stock,emoji,image_url,sort_order FROM products "+
    "WHERE shop_id=$1 AND ($2::text='' OR kind=$2) AND active=TRUE AND stock>=0 AND price>0 AND "+
    "(name_en ILIKE $3 ESCAPE '\\' OR name_bn ILIKE $3 ESCAPE '\\' OR category ILIKE $3 ESCAPE '\\') "+
    "ORDER BY sort_order,name_en LIMIT 200";
  const rows=await c.db().query(sql,[shopId,kind,search]);
  return c.respond(res,200,{ok:true,products:rows.rows});
 }catch(e){return c.fail(res,e);}
};
