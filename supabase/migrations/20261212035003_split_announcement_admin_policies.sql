-- Keep public/admin announcement visibility in the public read policy and
-- scope the administrator policy to writes only.
begin;

drop policy if exists announcements_admin_write on public.announcements;

create policy announcements_admin_insert
  on public.announcements for insert to authenticated
  with check (public.is_siseon_admin());

create policy announcements_admin_update
  on public.announcements for update to authenticated
  using (public.is_siseon_admin())
  with check (public.is_siseon_admin());

create policy announcements_admin_delete
  on public.announcements for delete to authenticated
  using (public.is_siseon_admin());

commit;
