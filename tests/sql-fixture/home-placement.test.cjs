const {PGlite}=require('@electric-sql/pglite'),db=new PGlite(),assert=require('node:assert/strict');
require('node:test').test('home placement ranking, access, conflict, rotation and eligibility',async()=>{
await db.exec("create role anon;create role authenticated;create role service_role;create schema private;create schema auth;create function auth.uid() returns uuid language sql as $$select gen_random_uuid()$$;create function public.is_siseon_admin() returns boolean language sql as $$select current_setting('test.admin',true)='yes' is true$$;create table admin_audit_log(actor_id uuid,action text,target text,reason text);create table topic_candidates(id uuid primary key,status text,published_at timestamptz,expires_at timestamptz,category text);create table topic_votes(topic_id uuid,created_at timestamptz);create table issue_posts(id uuid,topic_id uuid,status text);create table issue_comments(post_id uuid,status text,created_at timestamptz);insert into topic_candidates select gen_random_uuid(),'approved',now()-i*interval '1 hour',now()+interval '1 day',i::text from generate_series(1,7) i;");
await db.exec(require('fs').readFileSync(require('node:path').join(__dirname,'../../supabase/migrations/20261216060000_home_placement.sql'),'utf8'));
const ids=(await db.query('select id from topic_candidates order by published_at desc')).rows.map(x=>x.id);
const rank=async()=> (await db.query('select service_home_slots($1,$2) as r',[ids,[ids[5]]])).rows[0].r;
await db.query('insert into topic_votes values($1,now()),($2,now()-interval \'25 hours\')',[ids[3],ids[2]]);
await db.query("insert into issue_posts values($1,$1,'published')",[ids[4]]);
await db.query("insert into issue_comments values($1,'published',now())",[ids[4]]);
assert.deepEqual((await rank()).slots,[ids[0],ids[3],ids[4],ids[5]]);
await assert.rejects(db.query("select admin_pin_home($1,null)",[ids[2]]));
await db.exec("set test.admin='yes'");
await db.query("select admin_pin_home($1,null)",[ids[2]]);
assert.equal((await rank()).slots[0],ids[2]);
await assert.rejects(db.query("select admin_pin_home($1,null)",[ids[1]]));
await db.query("select admin_pin_home(null,$1)",[ids[2]]);
assert.equal((await rank()).slots[0],ids[0]);
await db.exec("update private.home_placement set bucket=bucket-interval '1 hour'");
assert.notEqual((await rank()).slots[3],ids[5]);
await db.query("update topic_candidates set status='hidden' where id=$1",[ids[3]]);
assert.ok(!(await rank()).slots.includes(ids[3]));
await db.close()
});
