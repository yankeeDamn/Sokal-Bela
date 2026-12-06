'use strict';
const c=require('../neon-core');
const gatepass=require('../gatepass');
module.exports=async(req,res)=>{
 if(!c.allow(req,res,'GET'))return;
 try{const s=await c.settings(c.db());return c.respond(res,200,{ok:true,settings:{...s,gatepass:await gatepass.config(c.db())}});}
 catch(e){return c.fail(res,e);}
};
