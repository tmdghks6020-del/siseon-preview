-- Draft for review. Apply only after explicit production approval.
create or replace function public.service_manage_promo_draft(
  p_action text, p_actor uuid, p_payload jsonb
) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  item public.generated_contents%rowtype;
  entry jsonb;
  result jsonb := '[]'::jsonb;
  target uuid;
begin
  if p_actor is null or not exists (
    select 1 from public.user_roles where user_id=p_actor and role='admin'
  ) then raise exception 'admin_required'; end if;

  if p_action = 'create' then
    if jsonb_typeof(p_payload) is distinct from 'array'
      or jsonb_array_length(p_payload) not between 1 and 3 then
      raise exception 'invalid_drafts';
    end if;
    for entry in select value from jsonb_array_elements(p_payload) loop
      if coalesce(entry->>'platform','') not in ('instagram','facebook','naver_blog')
        or coalesce(entry->>'issue_id','') = ''
        or coalesce(entry->>'issue_title','') = ''
        or jsonb_typeof(entry->'content') is distinct from 'object'
        or jsonb_typeof(entry->'sources') is distinct from 'array'
        or jsonb_typeof(entry->'brief') is distinct from 'object' then
        raise exception 'invalid_draft';
      end if;
      insert into public.generated_contents
        (issue_id,issue_title,platform,content,sources,brief,status,created_by)
      values (entry->>'issue_id',entry->>'issue_title',entry->>'platform',
        entry->'content',entry->'sources',entry->'brief','review_required',p_actor)
      returning * into item;
      result := result || jsonb_build_array(jsonb_build_object(
        'id',item.id,'platform',item.platform,'content',item.content));
    end loop;
    insert into public.content_audit(action,actor,details)
      values ('generated',p_actor,jsonb_build_object('issue_id',item.issue_id,
        'platforms',(select jsonb_agg(value->'platform') from jsonb_array_elements(p_payload))));
    return result;
  end if;

  if p_action not in ('delete','regenerate') then raise exception 'invalid_action'; end if;
  target := (p_payload->>'id')::uuid;
  select * into item from public.generated_contents where id=target for update;
  if not found then raise exception 'content_not_found'; end if;
  if p_action = 'delete' then
    if item.status not in ('review_required','rejected') then raise exception 'content_locked'; end if;
    delete from public.generated_contents where id=target;
    insert into public.content_audit(action,content_id,actor)
      values ('content_rejected_deleted',target,p_actor);
  else
    if item.status in ('queued','publishing','published') then raise exception 'content_locked'; end if;
    if item.updated_at is distinct from (p_payload->>'updated_at')::timestamptz then
      raise exception 'content_changed';
    end if;
    if jsonb_typeof(p_payload->'content') is distinct from 'object'
      or jsonb_typeof(p_payload->'sources') is distinct from 'array' then
      raise exception 'invalid_draft';
    end if;
    update public.generated_contents set content=p_payload->'content',
      sources=p_payload->'sources',status='review_required',
      approved_by=null,approved_at=null,updated_at=now() where id=target;
    insert into public.content_audit(action,content_id,actor)
      values ('regenerated',target,p_actor);
  end if;
  return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.service_manage_promo_draft(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.service_manage_promo_draft(text,uuid,jsonb) to service_role;
