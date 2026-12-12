begin;
set local lock_timeout = '5s';

-- New suspensions receive an explicit end time. Historical suspended rows are
-- left NULL because the database has no trustworthy suspension-start time.
alter table public.member_profiles
  add column if not exists suspended_until timestamptz;

create index if not exists member_profiles_suspension_expiry_idx
  on public.member_profiles (suspended_until)
  where status = 'suspended' and suspended_until is not null;

create or replace function private.guard_member_writes()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  profile_status text;
  profile_suspended_until timestamptz;
  incoming jsonb := to_jsonb(new);
  previous jsonb;
  expected_status text;
begin
  if current_user not in ('anon', 'authenticated') or public.is_siseon_admin() then
    return new;
  end if;
  if TG_OP = 'UPDATE' then previous := to_jsonb(old); end if;
  if TG_TABLE_NAME = 'member_profiles' then
    if (TG_OP = 'INSERT' and (new.status <> 'active' or new.trust_level <> 'member' or new.suspended_until is not null))
       or (TG_OP = 'UPDATE' and (new.status, new.trust_level, new.suspended_until) is distinct from (old.status, old.trust_level, old.suspended_until)) then
      raise exception using errcode = '42501', message = '운영자만 계정 상태와 정지 기간을 변경할 수 있습니다.';
    end if;
    return new;
  end if;
  select status, suspended_until into profile_status, profile_suspended_until
    from public.member_profiles where user_id = auth.uid();
  if profile_status is null or profile_status = 'deleted'
     or (profile_status = 'suspended' and (profile_suspended_until is null or profile_suspended_until > now())) then
    raise exception using errcode = '42501', message = '현재 계정으로는 참여할 수 없습니다.';
  end if;
  if incoming ? 'status' then
    expected_status := case when TG_TABLE_NAME = 'topic_suggestions' then 'pending' else 'published' end;
    if (TG_OP = 'INSERT' and incoming->>'status' is distinct from expected_status)
       or (TG_OP = 'UPDATE' and incoming->>'status' is distinct from previous->>'status') then
      raise exception using errcode = '42501', message = '운영자만 게시 상태를 변경할 수 있습니다.';
    end if;
  end if;
  if TG_OP = 'UPDATE' and
     (incoming->'id', incoming->'author_id', incoming->'topic_id', incoming->'post_id', incoming->'created_at')
       is distinct from (previous->'id', previous->'author_id', previous->'topic_id', previous->'post_id', previous->'created_at') then
    raise exception using errcode = '42501', message = '작성자, 원래 게시 위치 및 작성 시각은 변경할 수 없습니다.';
  end if;
  return new;
end;
$$;

revoke execute on function private.guard_member_writes() from public, anon, authenticated;

-- Ensure the member write guard is attached even if an earlier migration was
-- partially applied or repaired. Preserve already-correct trigger instances.
do $$
declare
  table_name text;
  table_names text[] := array[
    'member_profiles','issue_posts','issue_comments','open_talk_posts',
    'open_talk_comments','topic_suggestions','topic_suggestion_interests'
  ];
  target_table regclass;
begin
  foreach table_name in array table_names loop
    target_table := to_regclass(format('public.%I', table_name));
    if target_table is null then
      raise exception 'required_member_write_table_missing: %', table_name;
    end if;
    if not exists (
      select 1 from pg_catalog.pg_trigger
       where tgrelid = target_table and tgname = 'guard_member_writes'
         and tgfoid = 'private.guard_member_writes()'::regprocedure and tgtype = 23 and not tgisinternal
    ) then
      execute format('drop trigger if exists guard_member_writes on public.%I', table_name);
      execute format('create trigger guard_member_writes before insert or update on public.%I for each row execute function private.guard_member_writes()', table_name);
    end if;
  end loop;

  target_table := to_regclass('public.topic_votes');
  if target_table is null then raise exception 'required_member_write_table_missing: topic_votes'; end if;
  if not exists (
    select 1 from pg_catalog.pg_trigger
     where tgrelid = target_table and tgname = 'guard_member_vote'
       and tgfoid = 'private.guard_member_writes()'::regprocedure and tgtype = 7 and not tgisinternal
  ) then
    execute 'drop trigger if exists guard_member_vote on public.topic_votes';
    execute 'create trigger guard_member_vote before insert on public.topic_votes for each row execute function private.guard_member_writes()';
  end if;
end;
$$;

-- Reactions use a SECURITY DEFINER RPC and have their own trigger. Keep that
-- write path aligned with the suspension expiry gate for both discussion boards.
create or replace function private.guard_issue_reaction_window()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  profile_status text;
  profile_suspended_until timestamptz;
  board_key text;
  post_key uuid;
begin
  if auth.uid() is not null and not public.is_siseon_admin() then
    select status, suspended_until into profile_status, profile_suspended_until
      from public.member_profiles where user_id = auth.uid();
    if profile_status is null or profile_status = 'deleted'
       or (profile_status = 'suspended' and (profile_suspended_until is null or profile_suspended_until > now())) then
      raise exception using errcode = '42501', message = '현재 계정으로는 반응을 남길 수 없습니다.';
    end if;
  end if;
  if tg_op = 'DELETE' then board_key := old.board; post_key := old.post_id;
  else board_key := new.board; post_key := new.post_id; end if;
  if auth.uid() is not null and board_key = 'issue' and not exists(
    select 1 from public.issue_posts p
     where p.id = post_key and p.status = 'published' and public.can_comment_topic(p.topic_id)
  ) then raise exception 'discussion_closed'; end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke execute on function private.guard_issue_reaction_window() from public, anon, authenticated;

do $$
declare
  target_table regclass := to_regclass('public.post_reactions');
begin
  if target_table is null then raise exception 'required_member_write_table_missing: post_reactions'; end if;
  if not exists (
    select 1 from pg_catalog.pg_trigger
     where tgrelid = target_table and tgname = 'guard_issue_reaction_window'
       and tgfoid = 'private.guard_issue_reaction_window()'::regprocedure and tgtype = 31 and not tgisinternal
  ) then
    execute 'drop trigger if exists guard_issue_reaction_window on public.post_reactions';
    execute 'create trigger guard_issue_reaction_window before insert or update or delete on public.post_reactions for each row execute function private.guard_issue_reaction_window()';
  end if;
end;
$$;

create or replace function public.change_topic_vote(p_topic_id uuid,p_choice text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not exists(
    select 1 from public.member_profiles
    where user_id=auth.uid() and (
      status in ('active','warned') or (status='suspended' and suspended_until is not null and suspended_until<=now())
    )
  ) then raise exception 'member_required'; end if;
  perform 1 from public.topic_candidates where id=p_topic_id and status='approved' and published_at<=now() and least(expires_at,published_at+interval '30 days')>now() for share;
  if not found then raise exception 'vote_closed'; end if;
  update public.topic_votes set choice=p_choice,changed_at=now()
  where topic_id=p_topic_id and user_id=auth.uid() and changed_at is null and choice<>p_choice;
  if not found then raise exception 'vote_change_unavailable'; end if;
end $$;

revoke execute on function public.change_topic_vote(uuid,text) from public, anon;
grant execute on function public.change_topic_vote(uuid,text) to authenticated;

create or replace function private.finish_member_suggestions()
returns void language plpgsql security definer set search_path='' as $$
declare s public.topic_suggestions%rowtype; inserted_candidate uuid; supporters bigint;
begin
 for s in select * from public.topic_suggestions where status='pending' and qualified_at is null and created_at+interval '15 days'<=now() for update skip locked loop
   select count(*) into supporters from public.topic_suggestion_interests i join public.member_profiles m on m.user_id=i.user_id
    where i.suggestion_id=s.id and i.created_at<s.created_at+interval '15 days'
      and (m.status in ('active','warned') or (m.status='suspended' and m.suspended_until is not null and m.suspended_until<=now()));
   if supporters>=10 then
     insert into public.topic_candidates(batch_id,category,title,intro,trending_reason,source,source_date,source_url,for_text,against_text,data_signals,created_by)
     values('member-suggestion-'||s.id,s.category,s.title,s.rationale,'공개 회원 제안 · 응원 '||supporters||'명','회원 제안',s.created_at::date,
        coalesce(s.source_url,''),s.for_text,s.against_text,jsonb_build_object('suggestionId',s.id,'manualReviewRequired',true),s.author_id)
     returning id into inserted_candidate;
     update public.topic_suggestions set candidate_id=inserted_candidate,qualified_at=s.created_at+interval '15 days' where id=s.id;
   else
     update public.topic_suggestions set status='rejected',review_note='기간 만료 · 목표 미달' where id=s.id;
   end if;
 end loop;
end $$;

revoke execute on function private.finish_member_suggestions() from public, anon, authenticated;

drop policy if exists interests_self_insert on public.topic_suggestion_interests;
create policy interests_self_insert on public.topic_suggestion_interests for insert to authenticated with check(
 user_id=auth.uid() and exists(
   select 1 from public.member_profiles m where m.user_id=auth.uid() and (
     m.status in ('active','warned') or (m.status='suspended' and m.suspended_until is not null and m.suspended_until<=now())
   )
 ) and exists(select 1 from public.topic_suggestions s where s.id=suggestion_id and s.status='pending' and now()<s.created_at+interval '15 days')
);

-- Retire any duplicate named job before installing one cleanup worker.
create or replace function private.expire_member_suspensions()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  expired_count integer;
begin
  with expired as (
    update public.member_profiles
       set status = 'active', suspended_until = null, updated_at = now()
     where status = 'suspended' and suspended_until is not null and suspended_until <= now()
     returning user_id
  )
  insert into public.admin_audit_log(actor_id, action, target, reason)
  select null, '회원 7일 정지 자동 해제', user_id::text, '정지 기간 7일 만료'
    from expired;
  get diagnostics expired_count = row_count;
  return expired_count;
end;
$$;

revoke all on function private.expire_member_suspensions() from public, anon, authenticated, service_role;

-- The scheduler runs under the role that installs this migration. Grant that
-- database role only the execution needed for its scheduled job.
do $$
declare scheduler_role name := current_user;
begin
  if scheduler_role in ('anon','authenticated','service_role','public') then
    raise exception 'privileged_database_role_required_for_member_suspension_expiry';
  end if;
  execute format('grant execute on function private.expire_member_suspensions() to %I', scheduler_role);
end;
$$;

do $$
declare
  existing_job record;
begin
  if not exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    raise exception 'pg_cron_required_for_member_suspension_expiry';
  end if;
  for existing_job in execute
    'select jobid from cron.job where jobname = $1'
    using 'siseon-expire-member-suspensions'
  loop
    execute 'select cron.unschedule($1)' using existing_job.jobid;
  end loop;
  perform cron.schedule(
    'siseon-expire-member-suspensions',
    '*/15 * * * *',
    'select private.expire_member_suspensions()'
  );
end;
$$;

commit;
