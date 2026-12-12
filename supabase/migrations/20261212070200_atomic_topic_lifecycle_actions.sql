-- Keep topic status transitions and their audit entries in one transaction.
-- Admin actions are initiated by the authenticated content-admin Edge Function;
-- scheduler actions are restricted to service_role with a NULL actor.
begin;

create or replace function public.admin_manage_topic_lifecycle(
  p_action text,
  p_topic_id uuid,
  p_actor uuid default null,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_topic public.topic_candidates%rowtype;
  v_now timestamptz := clock_timestamp();
  v_expires_at timestamptz;
  v_next_status text;
  v_audit_action text;
begin
  if p_action is null or p_action not in ('reject', 'publish-now', 'archive', 'delete', 'expire', 'publish-scheduled') then
    raise exception 'invalid_topic_lifecycle_action' using errcode = '22023';
  end if;

  if p_action in ('reject', 'publish-now', 'archive', 'delete') then
    if p_actor is null or not exists (
      select 1 from public.user_roles r where r.user_id = p_actor and r.role = 'admin'
    ) then
      raise exception 'admin_required' using errcode = '42501';
    end if;
  elsif p_actor is not null then
    raise exception 'scheduler_actor_must_be_null' using errcode = '42501';
  end if;

  -- Match the approval RPC's lock so an immediate publication cannot race a
  -- scheduled approval and bypass the duplicate-title check.
  if p_action = 'publish-now' then
    perform pg_advisory_xact_lock(hashtext('siseon:topic-approval'));
  elsif p_action = 'publish-scheduled' then
    perform pg_advisory_xact_lock(hashtext('siseon:topic-publication-day'));
  end if;

  if p_action = 'reject' and char_length(coalesce(p_note, '')) > 1000 then
    raise exception 'moderation_note_too_long' using errcode = '22023';
  end if;

  select * into v_topic
    from public.topic_candidates t
   where t.id = p_topic_id
   for update;
  if not found then
    raise exception 'topic_not_found' using errcode = 'P0002';
  end if;

  if p_action = 'reject' then
    if v_topic.status <> 'pending' then raise exception 'pending_topic_required' using errcode = '40001'; end if;
    update public.topic_candidates
       set status = 'rejected', decided_at = v_now,
           decision_note = left(coalesce(p_note, ''), 1000), updated_at = v_now
     where id = p_topic_id;
    v_next_status := 'rejected';
    v_audit_action := 'topic_rejected';
  elsif p_action = 'publish-now' then
    if v_topic.status <> 'pending' or v_topic.published_at is not null then
      raise exception 'pending_unpublished_topic_required' using errcode = '40001';
    end if;
    if exists (
      select 1 from public.topic_candidates t
       where t.id <> p_topic_id and t.status in ('approved', 'archived', 'hidden')
         and lower(regexp_replace(t.title, '[[:space:][:punct:]]', '', 'g'))
             = lower(regexp_replace(v_topic.title, '[[:space:][:punct:]]', '', 'g'))
    ) then raise exception 'duplicate_topic' using errcode = '23505'; end if;
    v_expires_at := date_trunc('day', (v_now at time zone 'Asia/Seoul') + interval '30 days') at time zone 'Asia/Seoul';
    update public.topic_candidates
       set status = 'approved', decided_at = v_now, scheduled_for = null,
           published_at = v_now, expires_at = v_expires_at,
           decision_note = '운영자 즉시 등록', updated_at = v_now
     where id = p_topic_id;
    v_next_status := 'approved';
    v_audit_action := 'topic_published_immediately';
  elsif p_action = 'archive' then
    if v_topic.status <> 'approved' then raise exception 'approved_topic_required' using errcode = '40001'; end if;
    update public.topic_candidates set status = 'archived', archived_at = v_now, updated_at = v_now
     where id = p_topic_id;
    v_next_status := 'archived';
    v_audit_action := 'topic_archived';
  elsif p_action = 'delete' then
    if v_topic.status <> 'approved' then raise exception 'approved_topic_required' using errcode = '40001'; end if;
    update public.topic_candidates set status = 'deleted', archived_at = null, updated_at = v_now
     where id = p_topic_id;
    v_next_status := 'deleted';
    v_audit_action := 'topic_deleted';
  elsif p_action = 'expire' then
    if v_topic.status <> 'approved' or v_topic.expires_at is null or v_topic.expires_at > v_now then
      raise exception 'expired_approved_topic_required' using errcode = '40001';
    end if;
    update public.topic_candidates set status = 'archived', archived_at = v_topic.expires_at, updated_at = v_now
     where id = p_topic_id;
    v_next_status := 'archived';
    v_audit_action := 'topic_expired_archived';
  else
    if v_topic.status <> 'approved' or v_topic.published_at is not null
      or v_topic.scheduled_for is null or v_topic.scheduled_for > v_now then
      raise exception 'due_scheduled_topic_required' using errcode = '40001';
    end if;
    if exists (
      select 1 from public.topic_candidates t
       where t.id <> p_topic_id and t.status = 'approved'
         and t.published_at >= date_trunc('day', v_now at time zone 'Asia/Seoul') at time zone 'Asia/Seoul'
         and t.published_at < (date_trunc('day', v_now at time zone 'Asia/Seoul') + interval '1 day') at time zone 'Asia/Seoul'
    ) then raise exception 'topic_already_published_today' using errcode = '23505'; end if;
    v_expires_at := date_trunc('day', (v_now at time zone 'Asia/Seoul') + interval '30 days') at time zone 'Asia/Seoul';
    update public.topic_candidates set published_at = v_now, expires_at = v_expires_at, updated_at = v_now
     where id = p_topic_id;
    v_next_status := 'approved';
    v_audit_action := 'topic_published';
  end if;

  insert into public.content_audit(action, content_id, actor, details)
  values (
    v_audit_action, p_topic_id, p_actor,
    jsonb_build_object(
      'title', v_topic.title,
      'category', v_topic.category,
      'note', case when p_action = 'reject' then left(coalesce(p_note, ''), 1000) else null end,
      'published_at', case when p_action in ('publish-now', 'publish-scheduled') then v_now else null end,
      'expires_at', v_expires_at,
      'archived_at', case when p_action = 'expire' then v_topic.expires_at when p_action = 'archive' then v_now else null end
    )
  );

  return jsonb_build_object(
    'id', p_topic_id,
    'status', v_next_status,
    'published_at', case when p_action = 'publish-now' then v_now when p_action = 'publish-scheduled' then v_now else v_topic.published_at end,
    'expires_at', coalesce(v_expires_at, v_topic.expires_at),
    'scheduled_for', case when p_action = 'publish-now' then null else v_topic.scheduled_for end
  );
end;
$$;

revoke all on function public.admin_manage_topic_lifecycle(text, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_manage_topic_lifecycle(text, uuid, uuid, text) to service_role;

commit;
