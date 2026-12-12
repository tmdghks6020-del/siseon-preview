-- Give signed-in partnership inquiries a private, auditable reply path in My Page.
-- Anonymous legacy rows remain readable by admins and retain their internal notes.
begin;

alter table public.partnership_inquiries
  add column if not exists admin_reply text not null default '',
  add column if not exists replied_at timestamptz;

-- Public/member form inserts must never be able to impersonate an operator reply.
create or replace function private.guard_public_form()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  payload jsonb := to_jsonb(new);
  actor uuid := auth.uid();
  attempts integer;
  max_submissions integer := case when actor is null then 60 else 12 end;
begin
  if current_setting('role', true) not in ('anon','authenticated') then return new; end if;
  if payload->>'status' is distinct from 'pending'
     or coalesce(payload->>'admin_note','') <> ''
     or payload->>'reviewed_at' is not null
     or payload->>'reviewed_by' is not null
     or payload->>'answered_at' is not null
     or (tg_table_name = 'partnership_inquiries'
         and (coalesce(payload->>'admin_reply','') <> '' or payload->>'replied_at' is not null)) then
    raise exception using errcode='42501', message='접수 상태는 운영자만 변경할 수 있습니다.';
  end if;
  if tg_table_name = 'user_reports' then
    if length(btrim(new.reason)) not between 1 and 200 or length(new.details) > 4000 then
      raise exception using errcode='22023', message='신고 사유와 내용을 확인해 주세요.';
    end if;
  elsif length(btrim(new.title)) not between 1 and 200 or length(btrim(new.message)) > 4000 then
    raise exception using errcode='22023', message='문의 제목과 내용을 확인해 주세요.';
  end if;
  new.created_at := now();
  insert into private.public_form_windows as limits
    values (tg_table_name, coalesce(actor::text, 'public'), date_trunc('hour', now()), 1)
  on conflict (form_name, identity, hour_start) do update
    set submissions = limits.submissions + 1 where limits.submissions < max_submissions
  returning submissions into attempts;
  if attempts is null then
    raise sqlstate 'PT429' using message='접수 요청이 많습니다. 잠시 후 다시 시도해 주세요.';
  end if;
  return new;
end;
$$;

create or replace function public.get_my_siseon_partnership_inquiries()
returns table(
  id uuid,
  title text,
  message text,
  created_at timestamptz,
  reply text,
  replied_at timestamptz
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select i.id, i.title, i.message, i.created_at,
         case when i.replied_at is not null then i.admin_reply end,
         i.replied_at
    from public.partnership_inquiries i
   where (select auth.uid()) is not null
     and i.user_id = (select auth.uid())
   order by i.created_at desc, i.id desc
$$;

revoke all on function public.get_my_siseon_partnership_inquiries() from public, anon;
grant execute on function public.get_my_siseon_partnership_inquiries() to authenticated;

create or replace function public.admin_reply_partnership_inquiry(
  p_inquiry_id uuid,
  p_reply text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_inquiry public.partnership_inquiries%rowtype;
  v_replied_at timestamptz := clock_timestamp();
begin
  if auth.uid() is null or not public.is_siseon_admin() then
    raise exception 'administrator access required' using errcode = '42501';
  end if;
  if p_inquiry_id is null
     or p_reply is null
     or char_length(btrim(p_reply)) not between 1 and 6000 then
    raise exception 'partnership reply is invalid' using errcode = '22023';
  end if;

  select * into v_inquiry
    from public.partnership_inquiries
   where id = p_inquiry_id
   for update;
  if not found then
    raise exception 'partnership inquiry not found' using errcode = 'P0002';
  end if;
  if v_inquiry.user_id is null then
    raise exception 'partnership inquiry is not linked to a member account' using errcode = '22023';
  end if;
  if v_inquiry.status = 'closed' then
    raise exception 'closed partnership inquiry cannot be replied to' using errcode = '55000';
  end if;

  update public.partnership_inquiries
     set status = 'answered', admin_reply = btrim(p_reply), replied_at = v_replied_at
   where id = v_inquiry.id;

  -- Do not copy the reply body or member contact details into the audit log.
  insert into public.admin_audit_log(actor_id, action, target, reason)
  values (auth.uid(), '제휴 문의 답변 저장', v_inquiry.id::text, '회원 마이페이지에 답변 저장');

  return jsonb_build_object(
    'id', v_inquiry.id,
    'status', 'answered',
    'replied_at', v_replied_at
  );
end;
$$;

revoke all on function public.admin_reply_partnership_inquiry(uuid, text) from public, anon;
grant execute on function public.admin_reply_partnership_inquiry(uuid, text) to authenticated;

commit;
