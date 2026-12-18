create table private.share_funnel (
  day date not null, topic uuid not null, channel text not null,
  visitor uuid not null, step integer not null check(step between 1 and 4),
  primary key(day,topic,channel,visitor)
);
alter table private.share_funnel enable row level security;
revoke all on private.share_funnel from public,anon,authenticated;

create function public.record_share_step(p_topic uuid,p_channel text,p_visitor uuid,p_step integer)
returns void language plpgsql security definer set search_path='' as $$
declare today date := (now() at time zone 'Asia/Seoul')::date;
begin
  if p_channel not in ('facebook','instagram','kakao','direct','other') or p_step not between 1 and 4
    or not exists(select from public.topic_candidates t where t.id=p_topic and t.status='approved'
      and t.hidden_at is null and t.published_at<=now() and (t.expires_at is null or t.expires_at>now()))
    then return; end if;
  if p_step=4 and not exists(select from public.topic_votes v where v.topic_id=p_topic
    and v.user_id=auth.uid() and v.created_at>=now()-interval '5 minutes') then return; end if;
  insert into private.share_funnel as f values(today,p_topic,p_channel,p_visitor,p_step)
    on conflict(day,topic,channel,visitor) do update set step=excluded.step where f.step<excluded.step;
  delete from private.share_funnel where day<today-29;
end $$;
revoke all on function public.record_share_step(uuid,text,uuid,integer) from public;
grant execute on function public.record_share_step(uuid,text,uuid,integer) to anon,authenticated;

create function public.admin_share_funnel(p_days integer default 1)
returns table(title text,channel text,views bigint,clicks bigint,arrivals bigint,votes bigint)
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select from public.user_roles r where r.user_id=auth.uid() and r.role='admin')
    then raise exception '관리자 권한이 필요합니다.' using errcode='42501'; end if;
  return query select t.title::text,f.channel,count(*),count(*) filter(where step>=2),
    count(*) filter(where step>=3),count(*) filter(where step=4)
    from private.share_funnel f join public.topic_candidates t on t.id=f.topic
    where f.day >= (now() at time zone 'Asia/Seoul')::date - case when p_days=7 then 6 else 0 end
    group by f.topic,t.title,f.channel order by count(*) desc;
end $$;
revoke all on function public.admin_share_funnel(integer) from public,anon;
grant execute on function public.admin_share_funnel(integer) to authenticated;
