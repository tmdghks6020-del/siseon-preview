create table private.news_seen (
  fingerprint text primary key,
  signature jsonb not null,
  seen_at timestamptz not null default now()
);
alter table private.news_seen enable row level security;
revoke all on private.news_seen from public,anon,authenticated;
create function public.service_news_seen(p_items jsonb default null,p_include boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare item jsonb; saved text; accepted text[]:='{}';
begin
 if p_items is null then
   return (select coalesce(jsonb_agg(signature),'[]'::jsonb) from private.news_seen where seen_at>now()-interval '24 hours');
 end if;
 if jsonb_array_length(p_items)>8 then raise exception 'too_many_items'; end if;
 delete from private.news_seen where seen_at<=now()-interval '24 hours';
 for item in select value from jsonb_array_elements(p_items) order by value->>'id' loop
   insert into private.news_seen(fingerprint,signature) values(item->>'id',item)
   on conflict do nothing returning fingerprint into saved;
   if saved is not null or p_include then accepted:=array_append(accepted,item->>'id'); end if;
 end loop;
 return to_jsonb(accepted);
end $$;
revoke all on function public.service_news_seen(jsonb,boolean) from public,anon,authenticated;
grant execute on function public.service_news_seen(jsonb,boolean) to service_role;
