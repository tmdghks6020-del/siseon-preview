-- These functions are invoked only by database triggers. Callers do not need
-- EXECUTE privilege for trigger execution, and the functions must not be RPCs.
begin;

revoke execute on function public.create_siseon_member_profile()
  from public, anon, authenticated;
revoke execute on function public.notify_topic_published()
  from public, anon, authenticated;
revoke execute on function public.notify_issue_comment()
  from public, anon, authenticated;
revoke execute on function public.notify_open_talk_comment()
  from public, anon, authenticated;

commit;
