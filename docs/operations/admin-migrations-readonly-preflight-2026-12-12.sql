-- Consolidated READ-ONLY preflight for migrations 003, 004, and 005.
-- Run in Supabase SQL Editor for the intended production project.
-- This file contains SELECT statements only. It returns schema, grants,
-- policies, and aggregate counts; it does not read member/report content or
-- change rows, schema, cron jobs, or migration history.
--
-- Run sections in order. If suspended_until_exists is false, skip the
-- suspended_until aggregate query. If pg_cron is not installed, skip cron.job.
-- Run the migration-history query only if the metadata check finds the table.

-- 1. Confirm target database and execution role.
select current_database() as database_name,
       current_user as database_role,
       current_setting('server_version') as postgres_version,
       now() as checked_at;

-- 2. Confirm fields used by the proposed functions and current UI.
select table_name, column_name, data_type, udt_name, is_nullable,
       column_default, is_identity
from information_schema.columns
where table_schema = 'public'
  and table_name in ('member_profiles','user_reports','open_talk_posts',
                     'issue_posts','post_reactions','admin_audit_log','topic_suggestion_interests')
order by table_name, ordinal_position;

-- 3. Constraints on relevant tables; definitions only, no row data.
select conrelid::regclass as table_name,
       conname as constraint_name,
       contype as constraint_type,
       pg_catalog.pg_get_constraintdef(oid) as definition
from pg_catalog.pg_constraint
where connamespace = 'public'::regnamespace
  and conrelid in (
    to_regclass('public.member_profiles'), to_regclass('public.user_reports'),
    to_regclass('public.open_talk_posts'), to_regclass('public.issue_posts'),
    to_regclass('public.post_reactions'), to_regclass('public.admin_audit_log'),
    to_regclass('public.topic_suggestion_interests')
  )
order by table_name::text, constraint_name;

-- 4. Aggregate counts only. No member IDs, report details, post text, or votes.
select status, count(*) as member_count
from public.member_profiles
group by status
order by status;

select target_type, status, count(*) as report_count
from public.user_reports
group by target_type, status
order by target_type, status;

-- 5. Check whether migration 004's expiry column exists.
select exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'member_profiles'
    and column_name = 'suspended_until'
) as suspended_until_exists;

-- Run only when suspended_until_exists above is true.
select count(*) filter (where status = 'suspended') as suspended_total,
       count(*) filter (where status = 'suspended' and suspended_until is null) as suspended_without_expiry
from public.member_profiles;

-- 6. Check cron availability and configured expiry job.
select extname, extversion from pg_catalog.pg_extension where extname = 'pg_cron';
select current_user as migration_executor;

-- Run only if pg_cron is installed.
select jobid, jobname, schedule, active, username
from cron.job
where jobname = 'siseon-expire-member-suspensions'
order by jobid;

-- 7. Inspect existing relevant function attributes/ACL, not function source.
select n.nspname as function_schema,
       p.proname as function_name,
       pg_catalog.pg_get_function_identity_arguments(p.oid) as arguments,
       pg_catalog.pg_get_userbyid(p.proowner) as function_owner,
       p.prosecdef as security_definer,
       p.proconfig as function_settings,
       p.proacl as function_acl,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute
from pg_catalog.pg_proc p
join pg_catalog.pg_namespace n on n.oid = p.pronamespace
where (n.nspname = 'public' and p.proname in
       ('is_siseon_admin','admin_moderate_post','admin_moderate_member','change_topic_vote'))
   or (n.nspname = 'private' and p.proname in
       ('guard_member_writes','guard_issue_reaction_window','finish_member_suggestions','expire_member_suspensions'))
order by n.nspname, p.proname, arguments;

-- 8. RLS state and policies for tables touched by the proposed RPCs.
select n.nspname as schema_name, c.relname as table_name,
       c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced
from pg_catalog.pg_class c
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('member_profiles','user_reports','open_talk_posts',
                    'issue_posts','post_reactions','admin_audit_log','topic_suggestion_interests')
order by c.relname;

select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_catalog.pg_policies
where schemaname = 'public'
  and tablename in ('member_profiles','user_reports','open_talk_posts',
                    'issue_posts','post_reactions','admin_audit_log','topic_suggestion_interests')
order by tablename, policyname;

-- Trigger attachment, enabled state, timing/events, and target function.
select n.nspname as schema_name, c.relname as table_name,
       t.tgname as trigger_name, t.tgenabled as enabled_state, t.tgtype as trigger_type,
       p.proname as function_name, pg_catalog.pg_get_triggerdef(t.oid) as trigger_definition
from pg_catalog.pg_trigger t
join pg_catalog.pg_class c on c.oid = t.tgrelid
join pg_catalog.pg_namespace n on n.oid = c.relnamespace
join pg_catalog.pg_proc p on p.oid = t.tgfoid
where not t.tgisinternal
  and n.nspname = 'public'
  and c.relname in ('member_profiles','issue_posts','issue_comments','open_talk_posts',
                    'open_talk_comments','topic_suggestions','topic_suggestion_interests',
                    'topic_votes','post_reactions')
order by c.relname, t.tgname;

-- 9. Table privileges relevant to authenticated/admin and scheduled execution.
select table_name, grantee, privilege_type, is_grantable
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('member_profiles','user_reports','open_talk_posts',
                     'issue_posts','post_reactions','admin_audit_log','topic_suggestion_interests')
  and grantee in ('authenticated','anon','public','service_role')
order by table_name, grantee, privilege_type;

-- 10. Check whether the migration history table exists before querying it.
select table_schema, table_name
from information_schema.tables
where table_schema = 'supabase_migrations'
  and table_name = 'schema_migrations';

-- Run only if section 10 confirms the table exists. Do not insert or repair.
-- select version, name
-- from supabase_migrations.schema_migrations
-- where version in ('20261212020102','20261212020625','20261212020637')
-- order by version;
