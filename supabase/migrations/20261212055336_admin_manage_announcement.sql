-- Save announcement changes and their administrator audit entry atomically.
-- Also reject stale browser edits so one admin cannot silently overwrite another.
begin;

create or replace function public.admin_manage_announcement(
  p_action text,
  p_announcement_id uuid default null,
  p_expected_updated_at timestamptz default null,
  p_category text default null,
  p_title text default null,
  p_summary text default null,
  p_body text default null,
  p_pinned boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_announcement public.announcements%rowtype;
  v_audit_action text;
begin
  if auth.uid() is null or not public.is_siseon_admin() then
    raise exception 'administrator access required' using errcode = '42501';
  end if;

  if p_action in ('create', 'update') then
    if p_category is null or btrim(p_category) = ''
      or p_title is null or btrim(p_title) = '' or char_length(btrim(p_title)) > 100
      or p_summary is null or btrim(p_summary) = '' or char_length(btrim(p_summary)) > 180
      or p_body is null or btrim(p_body) = '' then
      raise exception 'announcement fields are invalid' using errcode = '22023';
    end if;
  end if;

  if p_action = 'create' then
    insert into public.announcements(category, title, summary, body, published, pinned, created_by)
    values (btrim(p_category), btrim(p_title), btrim(p_summary), btrim(p_body), true, coalesce(p_pinned, false), auth.uid())
    returning * into v_announcement;
    v_audit_action := '공지 작성·게시';
  elsif p_action = 'update' then
    if p_announcement_id is null or p_expected_updated_at is null then
      raise exception 'announcement version is required' using errcode = '22023';
    end if;
    update public.announcements
       set category = btrim(p_category), title = btrim(p_title), summary = btrim(p_summary),
           body = btrim(p_body), pinned = coalesce(p_pinned, false),
           updated_at = greatest(clock_timestamp(), updated_at + interval '1 microsecond')
     where id = p_announcement_id and updated_at = p_expected_updated_at
     returning * into v_announcement;
    if not found then
      raise exception 'announcement changed or no longer exists; reload before retrying' using errcode = '40001';
    end if;
    v_audit_action := '공지 수정';
  elsif p_action = 'toggle-publish' then
    if p_announcement_id is null or p_expected_updated_at is null then
      raise exception 'announcement version is required' using errcode = '22023';
    end if;
    update public.announcements
       set published = not published,
           updated_at = greatest(clock_timestamp(), updated_at + interval '1 microsecond')
     where id = p_announcement_id and updated_at = p_expected_updated_at
     returning * into v_announcement;
    if not found then
      raise exception 'announcement changed or no longer exists; reload before retrying' using errcode = '40001';
    end if;
    v_audit_action := case when v_announcement.published then '공지 게시' else '공지 게시 내림' end;
  elsif p_action = 'toggle-pin' then
    if p_announcement_id is null or p_expected_updated_at is null then
      raise exception 'announcement version is required' using errcode = '22023';
    end if;
    update public.announcements
       set pinned = not pinned,
           updated_at = greatest(clock_timestamp(), updated_at + interval '1 microsecond')
     where id = p_announcement_id and updated_at = p_expected_updated_at
     returning * into v_announcement;
    if not found then
      raise exception 'announcement changed or no longer exists; reload before retrying' using errcode = '40001';
    end if;
    v_audit_action := case when v_announcement.pinned then '공지 상단 고정' else '공지 고정 해제' end;
  elsif p_action = 'delete' then
    if p_announcement_id is null or p_expected_updated_at is null then
      raise exception 'announcement version is required' using errcode = '22023';
    end if;
    delete from public.announcements
     where id = p_announcement_id and updated_at = p_expected_updated_at
     returning * into v_announcement;
    if not found then
      raise exception 'announcement changed or no longer exists; reload before retrying' using errcode = '40001';
    end if;
    v_audit_action := '공지 삭제';
  else
    raise exception 'unsupported announcement action' using errcode = '22023';
  end if;

  insert into public.admin_audit_log(actor_id, action, target, reason)
  values (
    auth.uid(),
    v_audit_action,
    v_announcement.title,
    '공지 ID: ' || v_announcement.id::text
  );

  return jsonb_build_object(
    'id', v_announcement.id,
    'category', v_announcement.category,
    'title', v_announcement.title,
    'summary', v_announcement.summary,
    'body', v_announcement.body,
    'published', v_announcement.published,
    'pinned', v_announcement.pinned,
    'created_at', v_announcement.created_at,
    'updated_at', v_announcement.updated_at
  );
end;
$$;

revoke all on function public.admin_manage_announcement(text, uuid, timestamptz, text, text, text, text, boolean) from public, anon;
grant execute on function public.admin_manage_announcement(text, uuid, timestamptz, text, text, text, text, boolean) to authenticated;

commit;
