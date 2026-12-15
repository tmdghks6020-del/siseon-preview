-- Match the full audit table row layout when assigning a %rowtype.
-- Atomic administrator post moderation and optional report decision.
-- Applied to production as migration version 20261212020102.
create or replace function public.admin_moderate_post(
  p_target_type text,
  p_target_id uuid,
  p_action text,
  p_reason text,
  p_report_id uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  report_row public.user_reports%rowtype;
  audit_row public.admin_audit_log%rowtype;
  next_post_status text;
  next_report_status text;
  audit_action text;
  changed_rows integer;
begin
  if auth.uid() is null or not public.is_siseon_admin() then
    raise exception 'admin_required' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('hide-post', 'delete-post', 'restore-post', 'dismiss-report') then
    raise exception 'invalid_moderation_action' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 1000 then
    raise exception 'moderation_reason_required' using errcode = '22023';
  end if;
  if p_target_type is null or p_target_type not in ('open_talk_post', 'issue_post') then
    raise exception 'unsupported_report_target' using errcode = '22023';
  end if;

  if p_report_id is not null then
    select * into report_row
      from public.user_reports
     where id = p_report_id
     for update;
    if not found then
      raise exception 'report_not_found' using errcode = 'P0002';
    end if;
    if report_row.status not in ('pending', 'reviewing') then
      raise exception 'report_already_reviewed' using errcode = '55000';
    end if;
    if report_row.target_type is distinct from p_target_type
       or report_row.target_id is distinct from p_target_id then
      raise exception 'report_target_mismatch' using errcode = '22023';
    end if;
  elsif p_action = 'dismiss-report' then
    raise exception 'report_required_for_dismissal' using errcode = '22023';
  end if;

  if p_action = 'dismiss-report' then
    next_report_status := 'dismissed';
    audit_action := '위반 아님 처리';
  else
    if p_target_id is null then
      raise exception 'reported_post_not_found' using errcode = 'P0002';
    end if;
    next_post_status := case p_action
      when 'hide-post' then 'hidden'
      when 'delete-post' then 'removed'
      when 'restore-post' then 'published'
    end;
    if p_target_type = 'open_talk_post' then
      update public.open_talk_posts
         set status = next_post_status, updated_at = now()
       where id = p_target_id;
    else
      update public.issue_posts
         set status = next_post_status, updated_at = now()
       where id = p_target_id;
    end if;
    get diagnostics changed_rows = row_count;
    if changed_rows <> 1 then
      raise exception 'reported_post_not_found' using errcode = 'P0002';
    end if;
    audit_action := case p_action
      when 'hide-post' then '게시글 숨김'
      when 'delete-post' then '게시글 삭제(복구 가능)'
      when 'restore-post' then '게시글 복구'
    end;
    if p_report_id is not null then
      next_report_status := 'resolved';
    end if;
  end if;

  if p_report_id is not null then
    update public.user_reports
       set status = next_report_status, reviewed_at = now(), reviewed_by = auth.uid()
     where id = report_row.id and status in ('pending', 'reviewing');
    get diagnostics changed_rows = row_count;
    if changed_rows <> 1 then
      raise exception 'report_changed_concurrently' using errcode = '40001';
    end if;
  end if;

  insert into public.admin_audit_log(actor_id, action, target, reason)
  values (
    auth.uid(), audit_action,
    p_target_type || ':' || coalesce(p_target_id::text, p_report_id::text, 'unknown'),
    btrim(p_reason)
  )
  returning * into audit_row;

  return jsonb_build_object(
    'report_id', p_report_id,
    'report_status', next_report_status,
    'target_type', p_target_type,
    'target_id', p_target_id,
    'post_status', next_post_status,
    'audit_entry', jsonb_build_object(
      'action', audit_row.action,
      'target', audit_row.target,
      'reason', audit_row.reason,
      'created_at', audit_row.created_at
    )
  );
end;
$$;

revoke all on function public.admin_moderate_post(text, uuid, text, text, uuid) from public, anon;
grant execute on function public.admin_moderate_post(text, uuid, text, text, uuid) to authenticated;


-- Keep member status/trust changes and their audit entry in one transaction.
-- Apply only after reviewing the member-moderation preflight and test on a
-- non-production project with disposable member fixtures.
create or replace function public.admin_moderate_member(
  p_member_id uuid,
  p_action text,
  p_reason text,
  p_trust_level text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  member_row public.member_profiles%rowtype;
  audit_row public.admin_audit_log%rowtype;
  next_status text;
  next_trust_level text;
  next_suspended_until timestamptz;
  audit_action text;
  changed_rows integer;
begin
  if auth.uid() is null or not public.is_siseon_admin() then
    raise exception 'admin_required' using errcode = '42501';
  end if;
  if p_member_id is null then
    raise exception 'member_required' using errcode = '22023';
  end if;
  if p_action is null or p_action not in ('warn-member','suspend-member','restore-member','change-role') then
    raise exception 'invalid_member_action' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_reason,''))) not between 1 and 1000 then
    raise exception 'member_action_reason_required' using errcode = '22023';
  end if;
  if (p_action = 'change-role' and (p_trust_level is null or p_trust_level not in ('member','trusted')))
     or (p_action <> 'change-role' and p_trust_level is not null) then
    raise exception 'invalid_member_trust_level' using errcode = '22023';
  end if;

  select * into member_row
    from public.member_profiles
   where user_id = p_member_id
   for update;
  if not found then
    raise exception 'member_not_found' using errcode = 'P0002';
  end if;
  if member_row.status = 'deleted' then
    raise exception 'deleted_member_cannot_be_moderated' using errcode = '55000';
  end if;

  next_status := member_row.status;
  next_trust_level := member_row.trust_level;
  next_suspended_until := member_row.suspended_until;
  case p_action
    when 'warn-member' then
      next_status := 'warned';
      next_suspended_until := null;
      audit_action := '회원 경고';
    when 'suspend-member' then
      next_status := 'suspended';
      next_suspended_until := now() + interval '7 days';
      audit_action := '회원 7일 정지';
    when 'restore-member' then
      next_status := 'active';
      next_suspended_until := null;
      audit_action := '회원 정지 해제';
    when 'change-role' then
      next_trust_level := p_trust_level;
      audit_action := '회원 권한 변경';
  end case;

  update public.member_profiles
     set status = next_status,
         suspended_until = next_suspended_until,
         trust_level = next_trust_level,
         updated_at = now()
   where user_id = p_member_id;
  get diagnostics changed_rows = row_count;
  if changed_rows <> 1 then
    raise exception 'member_changed_concurrently' using errcode = '40001';
  end if;

  insert into public.admin_audit_log(actor_id, action, target, reason)
  values (auth.uid(), audit_action, p_member_id::text, btrim(p_reason))
  returning * into audit_row;

  return jsonb_build_object(
    'member_id', p_member_id,
    'status', next_status,
    'suspended_until', next_suspended_until,
    'trust_level', next_trust_level,
    'audit_entry', jsonb_build_object(
      'action', audit_row.action,
      'target', audit_row.target,
      'reason', audit_row.reason,
      'created_at', audit_row.created_at
    )
  );
end;
$$;

revoke all on function public.admin_moderate_member(uuid,text,text,text) from public, anon;
grant execute on function public.admin_moderate_member(uuid,text,text,text) to authenticated;
