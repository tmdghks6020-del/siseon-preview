-- Return a suggestion's poll ID only after that poll is public.
create or replace function public.get_public_topic_suggestion_poll(p_suggestion_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $function$
  select c.id
  from public.topic_suggestions s
  join public.topic_candidates c on c.id = s.candidate_id
  where s.id = p_suggestion_id
    and s.status = 'approved'
    and c.status in ('approved', 'archived')
    and c.published_at is not null
    and (c.status = 'archived' or (c.published_at <= now() and c.expires_at > now()))
  limit 1
$function$;

revoke all on function public.get_public_topic_suggestion_poll(uuid) from public;
grant execute on function public.get_public_topic_suggestion_poll(uuid) to anon, authenticated;
