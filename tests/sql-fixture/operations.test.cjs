const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const db=new PGlite();
const admin='00000000-0000-4000-8000-000000000001';
const member='00000000-0000-4000-8000-000000000002';
const post='00000000-0000-4000-8000-000000000003';
const report='00000000-0000-4000-8000-000000000004';
const inquiry='00000000-0000-4000-8000-000000000005';
const other='00000000-0000-4000-8000-000000000006';
const migrations=path.join(__dirname,'../../supabase/migrations');
const read=name=>fs.readFileSync(path.join(migrations,name),'utf8');
async function actor(id,role='authenticated'){
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id||'']);
  await db.exec('set role '+role);
}
async function scalar(sql,args=[]){return Object.values((await db.query(sql,args)).rows[0])[0];}
before(async()=>{
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema private;
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function public.is_siseon_admin() returns boolean language sql stable as
      $$select auth.uid()='00000000-0000-4000-8000-000000000001'::uuid$$;
    create table public.admin_audit_log(id bigint generated always as identity primary key,actor_id uuid,action text,target text,reason text,created_at timestamptz default now());
    create table public.open_talk_posts(id uuid primary key,status text,updated_at timestamptz);
    create table public.issue_posts(id uuid primary key,status text,updated_at timestamptz);
    create table public.user_reports(id uuid primary key,target_type text,target_id uuid,status text,reviewed_at timestamptz,reviewed_by uuid);
    create table public.member_profiles(user_id uuid primary key,status text,trust_level text,suspended_until timestamptz,updated_at timestamptz);
    create table public.partnership_inquiries(id uuid primary key,user_id uuid,title text,message text,status text default 'pending',admin_note text default '',created_at timestamptz default now());
    create table private.public_form_windows(form_name text,identity text,hour_start timestamptz,submissions integer,primary key(form_name,identity,hour_start));
    grant usage on schema public,auth to authenticated,anon;
    grant select,insert,update on all tables in schema public to authenticated;
  `);
  await db.exec(read('20261212020102_admin_moderate_post.sql'));
  await db.exec(read('20261212020637_admin_moderate_member.sql'));
  await db.exec(read('20261212090019_20261212084624_partnership_member_replies.sql'));
  await db.exec(read('20261215024322_fix_moderation_audit_row_returning.sql'));
  await db.exec(`
    create trigger guard_partnership before insert on public.partnership_inquiries
      for each row execute function private.guard_public_form();
    create function public.fail_audit_fixture() returns trigger language plpgsql as
      $$begin if new.reason='force-fail' then raise exception 'fixture_audit_failure'; end if; return new; end$$;
    create trigger fail_audit_fixture before insert on public.admin_audit_log
      for each row execute function public.fail_audit_fixture();
  `);
  await db.query('insert into public.open_talk_posts values($1,\'published\',now())',[post]);
  await db.query("insert into public.user_reports(id,target_type,target_id,status) values($1,'open_talk_post',$2,'pending')",[report,post]);
  await db.query("insert into public.member_profiles(user_id,status,trust_level) values($1,'active','member')",[member]);
  await db.query("insert into public.partnership_inquiries(id,user_id,title,message) values($1,$2,'fixture','fixture'),($3,$4,'other','other')",[inquiry,member,other,admin]);
});
after(async()=>{await db.close();});

test('non-admin cannot moderate or reply',async()=>{
  await actor(member);
  await assert.rejects(db.query("select public.admin_moderate_post('open_talk_post',$1,'hide-post','test',$2)",[post,report]),/admin_required/);
  await assert.rejects(db.query("select public.admin_moderate_member($1,'suspend-member','test')",[member]),/admin_required/);
  await assert.rejects(db.query("select public.admin_reply_partnership_inquiry($1,'test')",[inquiry]),/administrator access required/);
});
test('post and report changes roll back when audit fails',async()=>{
  await actor(admin);
  await assert.rejects(db.query("select public.admin_moderate_post('open_talk_post',$1,'hide-post','force-fail',$2)",[post,report]),/fixture_audit_failure/);
  assert.equal(await scalar('select status from public.open_talk_posts where id=$1',[post]),'published');
  assert.equal(await scalar('select status from public.user_reports where id=$1',[report]),'pending');
  await db.query("select public.admin_moderate_post('open_talk_post',$1,'hide-post','test',$2)",[post,report]);
  assert.equal(await scalar('select status from public.open_talk_posts where id=$1',[post]),'hidden');
  assert.equal(await scalar('select status from public.user_reports where id=$1',[report]),'resolved');
  await assert.rejects(db.query("select public.admin_moderate_post('open_talk_post',$1,'hide-post','test',$2)",[post,report]),/report_already_reviewed/);
});
test('member suspension and restoration are atomic',async()=>{
  await actor(admin);
  await assert.rejects(db.query("select public.admin_moderate_member($1,'suspend-member','force-fail')",[member]),/fixture_audit_failure/);
  assert.equal(await scalar('select status from public.member_profiles where user_id=$1',[member]),'active');
  await db.query("select public.admin_moderate_member($1,'suspend-member','test')",[member]);
  assert.equal(await scalar('select status from public.member_profiles where user_id=$1',[member]),'suspended');
  assert.equal(await scalar("select suspended_until > now()+interval '6 days' from public.member_profiles where user_id=$1",[member]),true);
  await db.query("select public.admin_moderate_member($1,'restore-member','test')",[member]);
  assert.equal(await scalar('select suspended_until is null from public.member_profiles where user_id=$1',[member]),true);
});
test('partnership replies are owner-scoped and audited',async()=>{
  await actor(admin);
  await db.query("select public.admin_reply_partnership_inquiry($1,'answer')",[inquiry]);
  await actor(member);
  const rows=(await db.query('select * from public.get_my_siseon_partnership_inquiries()')).rows;
  assert.equal(rows.length,1);assert.equal(rows[0].id,inquiry);assert.equal(rows[0].reply,'answer');
  await assert.rejects(db.query("insert into public.partnership_inquiries(id,user_id,title,message,admin_reply) values(gen_random_uuid(),$1,'x','x','forged')",[member]),/접수 상태/);
  await actor(null,'anon');
  await assert.rejects(db.query('select * from public.get_my_siseon_partnership_inquiries()'),/permission denied/);
});
