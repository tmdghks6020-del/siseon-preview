-- Accept a full 90-day request even when the database clock advances after
-- the Edge Function creates its timestamps. Retention still limits the scan.
create or replace function public.admin_ai_usage_summary(p_since timestamptz, p_until timestamptz)
returns table (
  task text, provider text, model text, attempts bigint, successes bigint,
  failures bigint, success_rate numeric, p50_latency_ms integer,
  p95_latency_ms integer, input_tokens bigint, output_tokens bigint,
  estimated_cost_usd numeric
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_since is null or p_until is null or p_until <= p_since
     or p_until - p_since > interval '90 days'
     or p_until > now() + interval '1 minute' then
    raise exception 'invalid_ai_usage_range';
  end if;
  return query
  select e.task, e.provider, e.model, count(*)::bigint,
    count(*) filter (where e.outcome = 'success')::bigint,
    count(*) filter (where e.outcome = 'failure')::bigint,
    round(100.0 * count(*) filter (where e.outcome = 'success') / nullif(count(*),0), 1),
    round(percentile_cont(0.50) within group (order by e.latency_ms))::integer,
    round(percentile_cont(0.95) within group (order by e.latency_ms))::integer,
    sum(e.input_tokens)::bigint, sum(e.output_tokens)::bigint,
    sum(e.estimated_cost_usd)::numeric
  from public.ai_usage_events e
  where e.created_at >= greatest(p_since, now() - interval '90 days') and e.created_at < p_until
  group by e.task, e.provider, e.model
  order by e.task, e.provider, e.model;
end;
$$;
revoke all on function public.admin_ai_usage_summary(timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.admin_ai_usage_summary(timestamptz,timestamptz) to service_role;
