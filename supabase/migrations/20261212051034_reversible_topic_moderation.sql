-- Temporarily hide an approved public topic without changing its votes or schedule.
alter table public.topic_candidates
  add column if not exists hidden_at timestamptz;

alter table public.topic_candidates
  drop constraint if exists topic_candidates_status_check,
  add constraint topic_candidates_status_check
  check (status in ('pending', 'approved', 'archived', 'hidden', 'rejected', 'not_selected', 'deleted')),
  add constraint topic_candidates_hidden_state_check
  check ((status = 'hidden') = (hidden_at is not null));

create or replace function public.is_topic_hidden(p_topic_id uuid)
returns boolean
language sql stable security definer set search_path=''
as $$
  select exists (
    select 1 from public.topic_candidates t
    where t.id = p_topic_id and t.status = 'hidden'
  )
$$;

revoke all on function public.is_topic_hidden(uuid) from public, anon;
grant execute on function public.is_topic_hidden(uuid) to authenticated;

create or replace function public.admin_set_topic_visibility(
  p_topic_id uuid,
  p_action text,
  p_actor uuid,
  p_note text
)
returns jsonb
language plpgsql security definer set search_path=''
as $$
declare
  v_topic public.topic_candidates%rowtype;
  v_now timestamptz := now();
  v_next_status text;
begin
  if p_action is null or p_action not in ('hide', 'restore-hidden') then
    raise exception 'invalid_topic_visibility_action';
  end if;
  if p_actor is null or not exists (
    select 1 from public.user_roles r where r.user_id=p_actor and r.role='admin'
  ) then
    raise exception 'admin_required';
  end if;
  if nullif(btrim(p_note), '') is null or length(p_note) > 500 then
    raise exception 'moderation_note_required';
  end if;

  select * into v_topic from public.topic_candidates t
  where t.id=p_topic_id for update;
  if not found then raise exception 'topic_not_found'; end if;

  if p_action='hide' then
    if v_topic.status <> 'approved' or v_topic.published_at is null
      or v_topic.published_at > v_now or v_topic.expires_at is null or v_topic.expires_at <= v_now then
      raise exception 'active_approved_topic_required';
    end if;
    v_next_status := 'hidden';
    update public.topic_candidates set status='hidden',hidden_at=v_now
    where id=p_topic_id;
  else
    if v_topic.status <> 'hidden' or v_topic.published_at is null
      or v_topic.published_at > v_now or v_topic.expires_at is null or v_topic.expires_at <= v_now then
      raise exception 'restorable_hidden_topic_required';
    end if;
    v_next_status := 'approved';
    update public.topic_candidates set status='approved',hidden_at=null
    where id=p_topic_id;
  end if;

  insert into public.content_audit(action,content_id,actor,details)
  values (
    case when p_action='hide' then 'topic_temporarily_hidden' else 'topic_restored' end,
    p_topic_id,p_actor,
    jsonb_build_object('title',v_topic.title,'category',v_topic.category,'note',btrim(p_note),'hidden_at',case when p_action='hide' then v_now else null end)
  );
  return jsonb_build_object('id',p_topic_id,'status',v_next_status,'hidden_at',case when p_action='hide' then v_now else null end);
end;
$$;

revoke all on function public.admin_set_topic_visibility(uuid,text,uuid,text) from public, anon, authenticated;
grant execute on function public.admin_set_topic_visibility(uuid,text,uuid,text) to service_role;

create or replace function public.get_topic_vote_results(p_topic_id uuid)
returns table(choice text, vote_count bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null
    or public.is_topic_hidden(p_topic_id)
    or (
      not exists(select 1 from public.topic_votes v where v.topic_id=p_topic_id and v.user_id=auth.uid())
      and not public.is_topic_archived(p_topic_id)
    ) then
    raise exception 'vote_required';
  end if;
  return query select v.choice, sum(v.vote_count)::bigint
    from private.topic_vote_totals v where v.topic_id=p_topic_id group by v.choice;
end;
$$;

drop policy if exists issue_post_read_after_vote on public.issue_posts;
create policy issue_post_read_after_vote on public.issue_posts
for select to authenticated
using (
  public.is_siseon_admin()
  or (
    status = 'published'
    and not public.is_topic_hidden(topic_id)
    and (
      exists(select 1 from public.topic_votes v where v.topic_id=issue_posts.topic_id and v.user_id=auth.uid())
      or public.is_topic_archived(topic_id)
    )
  )
);

create or replace function public.notify_topic_published()
returns trigger
language plpgsql security definer set search_path=''
as $$
begin
  if new.status='approved' and old.status is distinct from 'approved' and old.status is distinct from 'hidden' then
    insert into public.user_notifications(user_id,kind,title,body,target_path)
    select u.id,'new_topic','새 투표가 등록됐습니다',new.title,'?issue=topic-'||new.id::text
    from auth.users u left join public.notification_preferences p on p.user_id=u.id
    where u.id is distinct from new.created_by and coalesce(p.new_topics,true);
  end if;
  return new;
end;
$$;
