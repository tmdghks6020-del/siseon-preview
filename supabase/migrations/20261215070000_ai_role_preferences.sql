-- Empty preferences preserve the existing production routing.
create table public.ai_role_preferences (
  role text primary key,
  provider text not null,
  updated_at timestamptz not null default now(),
  constraint ai_role_provider_allowed check (
    (role='public_news_screen' and provider in ('gemini','groq'))
    or (role in ('public_topic_generation','public_social_draft') and provider in ('gemini','groq','cloudflare','openrouter'))
    or (role in ('editorial_topic_generation','community_comment_review','topic_rewrite',
                 'editorial_social_draft','beta_bot_content') and provider in ('groq','cloudflare','openrouter'))
  )
);
alter table public.ai_role_preferences enable row level security;
revoke all on public.ai_role_preferences from public,anon,authenticated;
grant select on public.ai_role_preferences to service_role;

create function public.service_set_ai_role_preference(p_actor uuid,p_role text,p_provider text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare previous text;
begin
  if p_actor is null or not exists(select 1 from public.user_roles where user_id=p_actor and role='admin') then
    raise exception 'admin_required' using errcode='42501';
  end if;
  if p_role is null or p_role not in ('public_news_screen','public_topic_generation','editorial_topic_generation',
    'community_comment_review','topic_rewrite','public_social_draft','editorial_social_draft','beta_bot_content') then
    raise exception 'invalid_ai_role' using errcode='22023';
  end if;
  if p_provider is not null and exists (
    select 1 from public.integration_connections where provider::text=p_provider and enabled is false
  ) then raise exception 'ai_provider_disabled' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtext('siseon:ai-role:'||p_role));
  select provider into previous from public.ai_role_preferences where role=p_role;
  if previous is not distinct from p_provider then return; end if;
  if p_provider is null then
    delete from public.ai_role_preferences where role=p_role;
  else
    insert into public.ai_role_preferences(role,provider) values(p_role,p_provider)
    on conflict (role) do update set provider=excluded.provider,updated_at=now();
  end if;
  insert into public.content_audit(action,actor,details)
    values ('ai_role_preference_changed',p_actor,jsonb_build_object('role',p_role,'previous',previous,'provider',p_provider));
end;
$$;
revoke all on function public.service_set_ai_role_preference(uuid,text,text) from public,anon,authenticated;
grant execute on function public.service_set_ai_role_preference(uuid,text,text) to service_role;
