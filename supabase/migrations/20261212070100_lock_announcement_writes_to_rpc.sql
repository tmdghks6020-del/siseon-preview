-- Run only after the website has deployed admin_manage_announcement RPC calls.
-- Public SELECT remains unchanged; authenticated admin writes must use the
-- audited RPC so a direct REST mutation cannot bypass the audit row.
begin;

revoke insert, update, delete on public.announcements from public, anon, authenticated;

commit;
