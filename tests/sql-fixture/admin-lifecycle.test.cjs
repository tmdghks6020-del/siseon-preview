const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const db=new PGlite();
const root=process.env.SISEON_MIGRATIONS || path.join(__dirname,'../../supabase/migrations');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const admin='00000000-0000-4000-8000-000000000001';
const member='00000000-0000-4000-8000-000000000002';
const topic='00000000-0000-4000-8000-000000000003';
async function actor(id,role='authenticated'){
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id||'']);
  await db.exec('set role '+role);
}
async function scalar(sql,args=[]){return Object.values((await db.query(sql,args)).rows[0])[0]}
before(async()=>{
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function public.is_siseon_admin() returns boolean language sql stable as
      $$select auth.uid()='00000000-0000-4000-8000-000000000001'::uuid$$;
    create table public.user_roles(user_id uuid,role text);
    insert into public.user_roles values ('00000000-0000-4000-8000-000000000001','admin');
    create table public.announcements(id uuid primary key default gen_random_uuid(),category text,title text,
      summary text,body text,published boolean,pinned boolean,created_by uuid,
      created_at timestamptz default now(),updated_at timestamptz default now());
    create table public.admin_audit_log(actor_id uuid,action text,target text,reason text);
    create table public.topic_candidates(id uuid primary key,title text,category text,status text,
      decided_at timestamptz,scheduled_for timestamptz,published_at timestamptz,expires_at timestamptz,
      decision_note text,archived_at timestamptz,hidden_at timestamptz,updated_at timestamptz default now());
    create table public.content_audit(action text,content_id uuid,actor uuid,details jsonb);
    grant usage on schema public,auth to anon,authenticated,service_role;
  `);
  await db.exec(read('20261212055336_admin_manage_announcement.sql'));
  await db.exec(read('20261212055350_atomic_topic_lifecycle_actions.sql'));
  const visibility=read('20261212051034_reversible_topic_moderation.sql');
  const start=visibility.indexOf('create or replace function public.admin_set_topic_visibility(');
  const end=visibility.indexOf('create or replace function public.get_topic_vote_results(',start);
  assert.ok(start>=0 && end>start);
  await db.exec(visibility.slice(start,end));
  await db.exec(`
    create function public.fixture_fail_audit() returns trigger language plpgsql as
      $$begin if current_setting('fixture.fail_audit',true)='yes' then raise exception 'fixture_audit_failure'; end if; return new; end$$;
    create trigger fail_announcement before insert on public.admin_audit_log for each row execute function public.fixture_fail_audit();
    create trigger fail_topic before insert on public.content_audit for each row execute function public.fixture_fail_audit();
  `);
  await db.query("insert into public.topic_candidates(id,title,category,status) values($1,'fixture','test','pending')",[topic]);
});
after(async()=>{await db.close()});
test('announcement rejects non-admin and audit failure rolls back create',async()=>{
  const create="select public.admin_manage_announcement('create',null,null,'공지','제목','요약','본문',false)";
  await actor(member); await assert.rejects(db.query(create),/administrator access required/);
  await actor(admin);
  await db.exec("select set_config('fixture.fail_audit','yes',false)");
  await assert.rejects(db.query(create),/fixture_audit_failure/);
  await db.exec("select set_config('fixture.fail_audit','no',false)");
  await db.exec('reset role');
  assert.equal(await scalar('select count(*)::int from public.announcements'),0);
  await actor(admin); await db.query(create);
});
test('announcement rejects stale writes and audits state changes',async()=>{
  await actor(admin); await db.exec('reset role');
  const row=(await db.query('select id,updated_at::text as version from public.announcements')).rows[0];
  await actor(admin);
  await db.query("select public.admin_manage_announcement('toggle-pin',$1,$2)",[row.id,row.version]);
  await assert.rejects(db.query("select public.admin_manage_announcement('delete',$1,$2)",[row.id,row.version]),/changed or no longer exists/);
  await db.exec('reset role');
  assert.equal(await scalar('select pinned from public.announcements where id=$1',[row.id]),true);
  assert.equal(await scalar('select count(*)::int from public.admin_audit_log'),2);
});
test('topic lifecycle restricts execution and rolls back failed audit',async()=>{
  await actor(member);
  await assert.rejects(db.query("select public.admin_manage_topic_lifecycle('publish-now',$1,$2)",[topic,member]),/permission denied/);
  await actor(null,'service_role');
  await assert.rejects(db.query("select public.admin_manage_topic_lifecycle('publish-now',$1,$2)",[topic,member]),/admin_required/);
  await db.exec("select set_config('fixture.fail_audit','yes',false)");
  await assert.rejects(db.query("select public.admin_manage_topic_lifecycle('publish-now',$1,$2)",[topic,admin]),/fixture_audit_failure/);
  await db.exec("select set_config('fixture.fail_audit','no',false)");
  await db.exec('reset role');
  assert.equal(await scalar('select status from public.topic_candidates where id=$1',[topic]),'pending');
  await actor(null,'service_role');
  await db.query("select public.admin_manage_topic_lifecycle('publish-now',$1,$2)",[topic,admin]);
  await assert.rejects(db.query("select public.admin_manage_topic_lifecycle('publish-now',$1,$2)",[topic,admin]),/pending_unpublished_topic_required/);
  await db.query("select public.admin_manage_topic_lifecycle('archive',$1,$2)",[topic,admin]);
  await db.exec('reset role');
  assert.equal(await scalar('select status from public.topic_candidates where id=$1',[topic]),'archived');
  assert.equal(await scalar('select count(*)::int from public.content_audit'),2);
});
test('temporary hiding preserves schedule and restores only with an audit',async()=>{
  const id='00000000-0000-4000-8000-000000000004';
  await db.exec('reset role');
  await db.query("insert into public.topic_candidates(id,title,category,status,published_at,expires_at) values($1,'active','test','approved',now()-interval '1 day',now()+interval '1 day')",[id]);
  const original=await scalar('select expires_at::text from public.topic_candidates where id=$1',[id]);
  await actor(member);
  await assert.rejects(db.query("select public.admin_set_topic_visibility($1,'hide',$2,'test')",[id,admin]),/permission denied/);
  await actor(null,'service_role');
  await assert.rejects(db.query("select public.admin_set_topic_visibility($1,'hide',$2,'test')",[id,member]),/admin_required/);
  await db.exec("select set_config('fixture.fail_audit','yes',false)");
  await assert.rejects(db.query("select public.admin_set_topic_visibility($1,'hide',$2,'test')",[id,admin]),/fixture_audit_failure/);
  await db.exec("select set_config('fixture.fail_audit','no',false)");
  await db.exec('reset role');
  assert.equal(await scalar('select status from public.topic_candidates where id=$1',[id]),'approved');
  await actor(null,'service_role');
  await db.query("select public.admin_set_topic_visibility($1,'hide',$2,'test')",[id,admin]);
  await assert.rejects(db.query("select public.admin_set_topic_visibility($1,'hide',$2,'test')",[id,admin]),/active_approved_topic_required/);
  await db.query("select public.admin_set_topic_visibility($1,'restore-hidden',$2,'test')",[id,admin]);
  await db.exec('reset role');
  assert.equal(await scalar('select status from public.topic_candidates where id=$1',[id]),'approved');
  assert.equal(await scalar('select hidden_at is null from public.topic_candidates where id=$1',[id]),true);
  assert.equal(await scalar('select expires_at::text from public.topic_candidates where id=$1',[id]),original);
});
