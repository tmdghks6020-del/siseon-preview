-- Read-only preflight for the proposed report moderation RPC.
-- Run each section in the intended Supabase production project's SQL Editor.
-- This script reads schema metadata and aggregate counts only. It does not
-- read report details, reporter IDs, post content, or mutate any data.

-- 1) Confirm which database is selected.
select current_database() as database_name,
       current_user as database_role,
       current_setting('server_version') as postgres_version,
       now() as checked_at;

-- 2) Confirm the exact columns/types used by the RPC and current UI.
select table_name, column_name, data_type, udt_name, is_nullable,
       column_default, is_identity
from information_schema.columns
where table_schema = 'public'
  and table_name in ('user_reports', 'open_talk_posts', 'issue_posts', 'admin_audit_log')
order by table_name, ordinal_position;

-- 3) Inspect constraints on those tables without reading row data.
select conrelid::regclass as table_name,
       conname as constraint_name,
       contype as constraint_type,
       pg_catalog.pg_get_constraintdef(oid) as definition
from pg_catalog.pg_constraint
where connamespace = 'public'::regnamespace
  and conrelid in (
    to_regclass('public.user_reports'),
    to_regclass('public.open_talk_posts'),
    to_regclass('public.issue_posts'),
    to_regclass('public.admin_audit_log')
  )
order by table_name::text, constraint_name;

-- 4) Aggregate only: identify report target/status values and their counts.
-- This intentionally returns no report IDs, reporter IDs, reasons, details,
-- titles, or post bodies.
select target_type, status, count(*) as report_count
from public.user_reports
group by target_type, status
order by target_type, status;

-- 5) Check RLS enablement and policies on tables touched by the function.
select n.nspname as schema_name, c.relname as table_name,
       c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('user_reports', 'open_talk_posts', 'issue_posts', 'admin_audit_log')
order by c.relname;

select schemaname, tablename, policyname, permissive, roles,
       cmd, qual, with_check
from pg_catalog.pg_policies
where schemaname = 'public'
  and tablename in ('user_reports', 'open_talk_posts', 'issue_posts', 'admin_audit_log')
order by tablename, policyname;

-- 6) Check table/sequence privileges granted to authenticated.
select table_name, grantee, privilege_type, is_grantable
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('user_reports', 'open_talk_posts', 'issue_posts', 'admin_audit_log')
  and grantee in ('authenticated', 'anon', 'public', 'service_role')
order by table_name, grantee, privilege_type;

select object_schema, object_name, grantee, privilege_type, is_grantable
from information_schema.role_routine_grants
where object_schema = 'public'
  and object_name = 'is_siseon_admin'
order by grantee, privilege_type;

-- 7) Confirm the admin predicate and whether the proposed RPC already exists.
-- Only function attributes/ACL are returned; function source and credentials
-- are not inspected.
select n.nspname as schema_name, p.proname as function_name,
       pg_catalog.pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer,
       p.proconfig as function_settings,
       p.proacl as function_acl
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('is_siseon_admin', 'admin_moderate_report')
order by p.proname, arguments;

-- 8) Check migration history table existence before querying versions.
select table_schema, table_name
from information_schema.tables
where table_schema = 'supabase_migrations'
  and table_name = 'schema_migrations';

-- Run only if section 8 confirms the table exists. Do not insert/repair history.
-- select version, name
-- from supabase_migrations.schema_migrations
-- where version = '202612110003'
--    or name like '%admin_moderate_report%'
-- order by version;
