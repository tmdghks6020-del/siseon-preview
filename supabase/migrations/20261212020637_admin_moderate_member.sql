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
  returning id, action, target, reason, created_at into audit_row;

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
