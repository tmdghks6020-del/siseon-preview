const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const db=new PGlite();
const admin='00000000-0000-4000-8000-000000000001';
const member='00000000-0000-4000-8000-000000000002';
const scalar=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const call=async(action,actor,payload)=>scalar('select public.service_manage_promo_draft($1,$2,$3::jsonb)',[action,actor,JSON.stringify(payload)]);
const draft=platform=>({issue_id:'fixture',issue_title:'fixture',platform,content:{title:'fixture'},sources:[],brief:{}});
before(async()=>{
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.user_roles(user_id uuid,role text);
    create table public.generated_contents(id uuid primary key default gen_random_uuid(),
      issue_id text not null,issue_title text not null,platform text not null,
      content jsonb not null,sources jsonb not null,brief jsonb not null,status text not null,
      created_by uuid not null,approved_by uuid,approved_at timestamptz,updated_at timestamptz not null default now());
    create table public.content_audit(action text not null,content_id uuid,actor uuid,details jsonb default '{}');
    create function public.fail_audit() returns trigger language plpgsql as $$
    begin if current_setting('fixture.fail_audit',true)='yes' then raise exception 'fixture_audit_failure'; end if; return new; end $$;
    create trigger fail_audit before insert on public.content_audit for each row execute function public.fail_audit();
  `);
  await db.query("insert into public.user_roles values($1,'admin'),($2,'member')",[admin,member]);
  await db.exec(fs.readFileSync(path.join(__dirname,'../../supabase/migrations/20261215042109_service_manage_promo_draft_atomic.sql'),'utf8'));
});
after(async()=>db.close());
test('only service role can execute and non-admin actor is rejected',async()=>{
  for(const role of ['anon','authenticated','service_role']){
    assert.equal(await scalar("select has_function_privilege($1,'public.service_manage_promo_draft(text,uuid,jsonb)','execute')",[role]),role==='service_role');
  }
  await assert.rejects(call('create',member,[draft('facebook')]),/admin_required/);
});
test('batch creation and audit roll back together',async()=>{
  await db.exec("set fixture.fail_audit='yes'");
  await assert.rejects(call('create',admin,[draft('facebook'),draft('instagram')]),/fixture_audit_failure/);
  assert.equal(await scalar('select count(*)::int from public.generated_contents'),0);
  await db.exec("set fixture.fail_audit='no'");
  const rows=await call('create',admin,[draft('facebook'),draft('instagram')]);
  assert.equal(rows.length,2);
  assert.equal(await scalar('select count(*)::int from public.content_audit'),1);
});
test('regeneration checks concurrent edits and rolls back on audit failure',async()=>{
  const item=(await db.query('select id,updated_at::text from public.generated_contents order by platform limit 1')).rows[0];
  const payload={id:item.id,updated_at:item.updated_at,content:{title:'new'},sources:[]};
  await assert.rejects(call('regenerate',admin,{...payload,updated_at:'2000-01-01'}),/content_changed/);
  await db.exec("set fixture.fail_audit='yes'");
  await assert.rejects(call('regenerate',admin,payload),/fixture_audit_failure/);
  assert.equal(await scalar("select content->>'title' from public.generated_contents where id=$1",[item.id]),'fixture');
  await db.exec("set fixture.fail_audit='no'");
  await call('regenerate',admin,payload);
  assert.equal(await scalar("select content->>'title' from public.generated_contents where id=$1",[item.id]),'new');
});
test('delete is audited atomically and locked drafts cannot be removed',async()=>{
  const item=(await db.query('select id from public.generated_contents order by platform limit 1')).rows[0];
  await db.exec("set fixture.fail_audit='yes'");
  await assert.rejects(call('delete',admin,item),/fixture_audit_failure/);
  assert.equal(await scalar('select count(*)::int from public.generated_contents where id=$1',[item.id]),1);
  await db.exec("set fixture.fail_audit='no'");
  await db.query("update public.generated_contents set status='queued' where id=$1",[item.id]);
  await assert.rejects(call('delete',admin,item),/content_locked/);
  await db.query("update public.generated_contents set status='review_required' where id=$1",[item.id]);
  await call('delete',admin,item);
  assert.equal(await scalar('select count(*)::int from public.generated_contents where id=$1',[item.id]),0);
  assert.equal(await scalar("select count(*)::int from public.content_audit where action='content_rejected_deleted' and content_id=$1",[item.id]),1);
});
