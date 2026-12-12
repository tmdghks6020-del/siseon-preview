-- Preserve the existing RLS policy predicates while evaluating auth context once
-- per statement instead of once per row. Abort if production policy scope drifted.
begin;

do $$
declare
  policy_row record;
  next_qual text;
  next_check text;
  changed_count integer := 0;
  alter_sql text;
begin
  for policy_row in
    select schemaname, tablename, policyname, qual, with_check
      from pg_catalog.pg_policies
     where schemaname = 'public'
       and (
         coalesce(qual, '') ilike '%auth.uid()%'
         or coalesce(qual, '') ilike '%auth.role()%'
         or coalesce(with_check, '') ilike '%auth.uid()%'
         or coalesce(with_check, '') ilike '%auth.role()%'
       )
     order by tablename, policyname
  loop
    next_qual := policy_row.qual;
    next_check := policy_row.with_check;
    if next_qual is not null then
      next_qual := replace(replace(next_qual, 'auth.uid()', '(select auth.uid())'), 'auth.role()', '(select auth.role())');
    end if;
    if next_check is not null then
      next_check := replace(replace(next_check, 'auth.uid()', '(select auth.uid())'), 'auth.role()', '(select auth.role())');
    end if;

    alter_sql := format('alter policy %I on %I.%I', policy_row.policyname, policy_row.schemaname, policy_row.tablename);
    if next_qual is not null then alter_sql := alter_sql || format(' using (%s)', next_qual); end if;
    if next_check is not null then alter_sql := alter_sql || format(' with check (%s)', next_check); end if;
    execute alter_sql;
    changed_count := changed_count + 1;
  end loop;

  if changed_count <> 27 then
    raise exception 'expected 27 auth-context RLS policies, found %', changed_count;
  end if;
end;
$$;

commit;
