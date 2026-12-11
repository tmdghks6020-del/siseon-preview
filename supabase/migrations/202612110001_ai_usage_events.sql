begin;

create table if not exists public.ai_usage_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  provider text not null check (provider in ('openai','gemini','openrouter','exaone','groq','cloudflare')),
  model text not null check (char_length(model) between 1 and 150),
  task text not null check (task in (
    'topic_news_screen','community_comment_review','topic_generation','topic_rewrite','social_draft','blog_edit',
    'image_generation','image_review','beta_bot_content','connection_test',
    'role_topic_selection','role_social_draft','role_naver_edit','role_image_generate','role_image_review'
  )),
  outcome text not null check (outcome in ('success','failure')),
  error_kind text check (error_kind is null or error_kind in (
    'rate_limited','auth_error','billing_error','model_error','rejected','network_or_timeout',
    'invalid_response','provider_error','validation_error'
  )),
  latency_ms integer not null check (latency_ms between 0 and 600000),
  input_tokens bigint check (input_tokens is null or input_tokens >= 0),
  output_tokens bigint check (output_tokens is null or output_tokens >= 0),
  estimated_cost_usd numeric(14,8) check (estimated_cost_usd is null or estimated_cost_usd >= 0),
  pricing_version text check (pricing_version is null or char_length(pricing_version) <= 40),
  is_fallback boolean not null default false,
  check ((outcome = 'success' and error_kind is null) or (outcome = 'failure' and error_kind is not null))
);

create index if not exists ai_usage_events_created_idx on public.ai_usage_events (created_at desc);
create index if not exists ai_usage_events_group_idx on public.ai_usage_events (task, provider, model, created_at desc);

alter table public.ai_usage_events enable row level security;
revoke all on public.ai_usage_events from public, anon, authenticated;
grant select on public.ai_usage_events to authenticated;
grant insert on public.ai_usage_events to service_role;

drop policy if exists ai_usage_events_admin_read on public.ai_usage_events;
create policy ai_usage_events_admin_read on public.ai_usage_events
  for select to authenticated using (public.is_siseon_admin());

create or replace function public.admin_ai_usage_summary(p_since timestamptz, p_until timestamptz)
returns table (
  task text,
  provider text,
  model text,
  attempts bigint,
  successes bigint,
  failures bigint,
  success_rate numeric,
  p50_latency_ms integer,
  p95_latency_ms integer,
  input_tokens bigint,
  output_tokens bigint,
  estimated_cost_usd numeric
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_since is null or p_until is null or p_until <= p_since
     or p_since < now() - interval '90 days' or p_until > now() + interval '1 minute' then
    raise exception 'invalid_ai_usage_range';
  end if;

  return query
  select e.task, e.provider, e.model,
    count(*)::bigint,
    count(*) filter (where e.outcome = 'success')::bigint,
    count(*) filter (where e.outcome = 'failure')::bigint,
    round(100.0 * count(*) filter (where e.outcome = 'success') / nullif(count(*),0), 1),
    round(percentile_cont(0.50) within group (order by e.latency_ms))::integer,
    round(percentile_cont(0.95) within group (order by e.latency_ms))::integer,
    sum(e.input_tokens)::bigint,
    sum(e.output_tokens)::bigint,
    sum(e.estimated_cost_usd)::numeric
  from public.ai_usage_events e
  where e.created_at >= p_since and e.created_at < p_until
  group by e.task, e.provider, e.model
  order by e.task, e.provider, e.model;
end;
$$;

revoke all on function public.admin_ai_usage_summary(timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.admin_ai_usage_summary(timestamptz,timestamptz) to service_role;

-- User-approved raw-event retention window: keep a 90-day rolling window.
select cron.unschedule(jobid) from cron.job where jobname = 'siseon-ai-usage-cleanup';
select cron.schedule(
  'siseon-ai-usage-cleanup',
  '27 4 * * *',
  $$delete from public.ai_usage_events where created_at < now() - interval '90 days'$$
);

commit;
