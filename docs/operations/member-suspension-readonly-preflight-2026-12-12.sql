-- Historical preflight for migration 20261212020625 (already applied to production).
-- READ ONLY: this file contains SELECT statements only. No personal report,
-- inquiry, post, or vote content is queried. It reads aggregate member counts
-- and schema, role, RLS, grants, and cron metadata.
-- Run statement groups in order:
--   1) Run the first 4 SELECTs. If expiry_column_exists is false, skip the
--      suspended_until aggregate SELECT immediately before it.
--   2) Run the pg_cron extension check. If no row is returned, skip cron.job.
--   3) Run the expiry function existence check. If false, skip its grants query.
--   4) Run the remaining catalog and policy queries.

select
  table_schema,
  table_name,
  column_name,
  data_type,
  is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name = 'member_profiles'
  and column_name in ('user_id', 'status', 'updated_at', 'suspended_until')
order by ordinal_position;

select
  column_name,
  is_nullable,
  data_type,
  is_identity,
  column_default
from information_schema.columns
where table_schema = 'public'
  and table_name = 'admin_audit_log'
  and column_name in ('id','actor_id','action','target','reason','created_at')
order by ordinal_position;

select
  status,
  count(*) as member_count,
  count(*) filter (where status = 'suspended') as suspended_count
from public.member_profiles
group by status
order by status;

select
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'member_profiles' and column_name = 'suspended_until'
  ) as expiry_column_exists;

-- Run only if expiry_column_exists above is true. Otherwise skip this query.
select
  count(*) filter (where status = 'suspended') as suspended_total,
  count(*) filter (where status = 'suspended' and suspended_until is null) as suspended_without_expiry
from public.member_profiles;

select extname, extversion
from pg_catalog.pg_extension
where extname = 'pg_cron';

select current_user as migration_executor;

-- Query cron.job only if pg_cron is installed; otherwise skip it.
select jobid, jobname, schedule, active, username
from cron.job
where jobname = 'siseon-expire-member-suspensions'
order by jobid;

-- First run this to confirm whether the expiry worker function is already installed.
select exists (
  select 1 from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'private' and p.proname = 'expire_member_suspensions'
) as expiry_function_exists;

-- Only if expiry_function_exists is true, inspect its current grants:
select
  r.rolname,
  has_function_privilege(r.rolname, 'private.expire_member_suspensions()', 'EXECUTE') as can_execute_expiry_function
from pg_catalog.pg_roles r
where r.rolname in ('postgres','service_role','supabase_admin')
order by r.rolname;

select
  n.nspname as function_schema,
  p.proname as function_name,
  pg_get_function_identity_arguments(p.oid) as arguments,
  p.prosecdef as security_definer,
  p.proconfig as function_settings,
  pg_get_userbyid(p.proowner) as function_owner
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where (n.nspname = 'private' and p.proname in ('guard_member_writes','finish_member_suggestions'))
   or (n.nspname = 'public' and p.proname = 'change_topic_vote')
order by n.nspname, p.proname;

select
  n.nspname as function_schema,
  p.proname as function_name,
  pg_get_userbyid(p.proowner) as function_owner,
  p.prosecdef as security_definer,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'private' and p.proname = 'guard_member_writes';

select
  schemaname,
  tablename,
  policyname,
  roles,
  cmd,
  qual,
  with_check
from pg_catalog.pg_policies
where schemaname = 'public'
  and tablename in ('member_profiles','topic_suggestion_interests')
order by tablename, policyname;

select
  grantee,
  privilege_type,
  is_grantable
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name = 'admin_audit_log'
order by grantee, privilege_type;
