const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const db=new PGlite();
const migration=fs.readFileSync(path.join(__dirname,'../../supabase/migrations/20261212081746_optimize_issue_post_read_policy.sql'),'utf8');
const admin='00000000-0000-4000-8000-000000000001';
const member='00000000-0000-4000-8000-000000000002';
const visitor='00000000-0000-4000-8000-000000000003';
before(async()=>{
  await db.exec(`
    create role authenticated; create role anon;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create table public.topics(id integer primary key,status text);
    create table public.topic_votes(topic_id integer,user_id uuid);
    create table public.issue_posts(id integer primary key,topic_id integer,status text);
    insert into public.topics values (1,'active'),(2,'hidden'),(3,'archived'),(4,'active');
    insert into public.issue_posts values (1,1,'published'),(2,2,'published'),(3,3,'published'),(4,4,'draft');
    insert into public.topic_votes values (1,'00000000-0000-4000-8000-000000000002'),(2,'00000000-0000-4000-8000-000000000002');
    create function public.is_siseon_admin() returns boolean language sql stable as
      $$select auth.uid()='00000000-0000-4000-8000-000000000001'::uuid$$;
    create function public.is_topic_hidden(integer) returns boolean language sql stable security definer as
      $$select exists(select 1 from public.topics where id=$1 and status='hidden')$$;
    create function public.is_topic_archived(integer) returns boolean language sql stable security definer as
      $$select exists(select 1 from public.topics where id=$1 and status='archived')$$;
    grant usage on schema public,auth to authenticated,anon;
    grant select on public.issue_posts,public.topic_votes to authenticated;
    alter table public.issue_posts enable row level security;
    create policy issue_post_read_after_vote on public.issue_posts for select to authenticated
      using (public.is_siseon_admin() or (status='published' and not public.is_topic_hidden(topic_id)
        and (exists(select 1 from public.topic_votes v where v.topic_id=issue_posts.topic_id and v.user_id=auth.uid())
        or public.is_topic_archived(topic_id))));
  `);
});
after(async()=>{await db.close()});
async function visible(id,role='authenticated'){
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id||'']);
  await db.exec('set role '+role);
  return (await db.query('select id from public.issue_posts order by id')).rows.map(r=>r.id);
}
test('optimized policy preserves admin, voted, archived, hidden and anonymous access',async()=>{
  const expected=[[1,2,3,4],[1,3],[3]];
  const before=[];
  for(const id of [admin,member,visitor]) before.push(await visible(id));
  assert.deepEqual(before,expected);
  await db.exec('reset role');
  await db.exec(migration);
  for(const [i,id] of [admin,member,visitor].entries()) assert.deepEqual(await visible(id),before[i]);
  await assert.rejects(visible(null,'anon'),/permission denied/);
});
