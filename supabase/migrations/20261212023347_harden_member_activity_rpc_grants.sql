-- Remove anonymous execution from RPCs that only record authenticated member activity.
-- Their function bodies still validate auth.uid(); the caller ACL now matches that contract.
-- Public site-visit RPCs remain callable by anon for aggregate traffic measurement.
revoke all on function public.record_member_visit(integer) from public, anon;
revoke all on function public.record_member_active_seconds(integer) from public, anon;

grant execute on function public.record_member_visit(integer) to authenticated;
grant execute on function public.record_member_active_seconds(integer) to authenticated;
