const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const db=new PGlite();
const root=path.resolve(__dirname,'../..');
const read=name=>fs.readFileSync(path.join(root,'supabase/migrations',name),'utf8');
const original=read('202612110001_ai_usage_events.sql');
const oldFunction=original.slice(original.indexOf('create or replace function public.admin_ai_usage_summary'),original.indexOf('-- User-approved'));
before(async()=>{
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table public.ai_usage_events(task text,provider text,model text,outcome text,latency_ms integer,
      input_tokens bigint,output_tokens bigint,estimated_cost_usd numeric,created_at timestamptz);`);
});
after(async()=>db.close());
test('90-day edge window survives elapsed database time while range and ACL remain bounded',async()=>{
  await db.exec(oldFunction);
  const {rows:[{until}]}=await db.query('select now() - interval \'2 seconds\' as until');
  const since=new Date(until.getTime()-90*86400000);
  await assert.rejects(db.query('select * from public.admin_ai_usage_summary($1,$2)',[since,until]),/invalid_ai_usage_range/);
  await db.exec(read('20261216032157_fix_ai_usage_summary_window.sql'));
  await db.exec(`insert into public.ai_usage_events values
    ('social_draft','groq','fixture','success',100,1,2,0,now()-interval '1 day'),
    ('social_draft','groq','fixture','failure',100,1,2,0,now()-interval '91 days');`);
  const {rows}=await db.query('select * from public.admin_ai_usage_summary($1,$2)',[since,until]);
  assert.equal(Number(rows[0].attempts),1);
  await assert.rejects(db.query('select * from public.admin_ai_usage_summary($1,$2)',[new Date(since.getTime()-1000),until]),/invalid_ai_usage_range/);
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select * from public.admin_ai_usage_summary($1,$2)',[since,until]),/permission denied/);
  await db.exec('reset role; set role service_role');
  assert.equal((await db.query('select * from public.admin_ai_usage_summary($1,$2)',[since,until])).rows.length,1);
  await db.exec('reset role');
});
