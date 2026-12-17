const {PGlite}=require('@electric-sql/pglite'),assert=require('node:assert/strict');
require('node:test').test('private 24h history, duplicate claim, override and expiry',async()=>{
 const db=new PGlite();
 try{
 await db.exec('create schema private;create role anon;create role authenticated;create role service_role;');
 await db.exec(require('fs').readFileSync('supabase/migrations/20261217090000_news_seen.sql','utf8'));
 const call=async(items=null,include=false)=>(await db.query('select service_news_seen($1,$2) as r',[items&&JSON.stringify(items),include])).rows[0].r;
 const a=[{id:'x',words:['a']}];
 assert.deepEqual(await call(a),['x']);
 assert.deepEqual(await call(a),[]);
 assert.deepEqual(await call(),a);
 await db.exec("update private.news_seen set seen_at=now()-interval '23 hours'");
 assert.deepEqual(await call(a,true),['x']);
 assert.equal((await db.query("select seen_at<now()-interval '22 hours' old from private.news_seen")).rows[0].old,true);
 await db.exec("update private.news_seen set seen_at=now()-interval '25 hours'");
 assert.deepEqual(await call(),[]);
 assert.deepEqual(await call(a),['x']);
 await db.exec('set role authenticated');
 await assert.rejects(call(),/permission denied/);
 }finally{await db.close()}
});
