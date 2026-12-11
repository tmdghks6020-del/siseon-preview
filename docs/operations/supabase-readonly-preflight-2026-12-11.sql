-- Read-only production preflight for the pending AI telemetry and content audit
-- migrations. Run each section in Supabase SQL Editor. No rows are inserted,
-- updated, deleted, or exposed; do not paste credentials into this file.

-- 1) Confirm project connection identity and relevant extensions.
select current_database() as database_name,
       current_user as database_role,
       current_setting('server_version') as postgres_version,
       now() as checked_at;

select extname, extversion
from pg_catalog.pg_extension
where extname in ('pg_cron', 'pgcrypto')
order by extname;

-- 2) Check whether tables exist and inspect column definitions only.
select table_name, column_name, data_type, udt_name, is_nullable,
       column_default, is_identity
from information_schema.columns
where table_schema = 'public'
  and table_name in ('ai_usage_events', 'content_audit')
order by table_name, ordinal_position;

-- 3) Inspect existing RLS enablement and all policies without reading table data.
select n.nspname as schema_name, c.relname as table_name,
       c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('ai_usage_events', 'content_audit')
order by c.relname;

select schemaname, tablename, policyname, permissive, roles,
       cmd, qual, with_check
from pg_catalog.pg_policies
where schemaname = 'public'
  and tablename in ('ai_usage_events', 'content_audit')
order by tablename, policyname;

-- 4) Inspect table grants. This reports role names and privileges only.
select table_name, grantee, privilege_type, is_grantable
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('ai_usage_events', 'content_audit')
order by table_name, grantee, privilege_type;

-- 5) Check migration tracking table availability first. If it exists, inspect
-- only the two pending migration version identifiers, not application data.
select table_schema, table_name
from information_schema.tables
where table_schema = 'supabase_migrations'
  and table_name = 'schema_migrations';

-- Run this query only when the preceding result confirms the table exists:
-- select version, name
-- from supabase_migrations.schema_migrations
-- where version in ('202612110001', '202612110002')
--    or name like '%ai_usage_events%'
--    or name like '%content_audit%'
-- order by version;

-- 6) If pg_cron is installed, inspect the cleanup job by exact job name only.
-- Run only after section 1 confirms pg_cron exists:
-- select jobid, schedule, command, active, username
-- from cron.job
-- where jobname = 'siseon-ai-usage-cleanup';

-- 7) Estimate the impact of the approved 90-day telemetry retention rule.
-- Run only if section 2 confirms public.ai_usage_events exists. Counts only;
-- no event details, prompts, outputs, actor identifiers, or sample rows.
-- select count(*) as telemetry_rows_older_than_90_days
-- from public.ai_usage_events
-- where created_at < now() - interval '90 days';

-- 8) Verify the admin predicate exists and inspect its security attributes.
select n.nspname as schema_name, p.proname as function_name,
       pg_catalog.pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer,
       p.proconfig as function_settings
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'is_siseon_admin'
order by arguments;
