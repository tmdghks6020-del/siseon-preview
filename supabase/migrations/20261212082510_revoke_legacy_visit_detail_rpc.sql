-- The current website uses record_site_visit for anonymous daily aggregates.
-- The legacy detail RPC accepts caller-supplied visitor and referrer values
-- and has no first-party call site, so it must not remain exposed as an RPC.
revoke execute on function public.record_site_visit_detail(uuid, text, text)
  from public, anon, authenticated;
