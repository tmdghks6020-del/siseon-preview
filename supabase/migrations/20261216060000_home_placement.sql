create table private.home_placement (
  bucket timestamptz primary key,
  pool uuid[] not null, photos uuid[] not null, slots uuid[] not null
);
create table private.home_feature (
  singleton boolean primary key default true check(singleton),
  topic uuid references public.topic_candidates(id) on delete set null
);
insert into private.home_feature default values;
revoke all on private.home_placement,private.home_feature from public,anon,authenticated;
alter table private.home_feature enable row level security;
alter table private.home_placement enable row level security;

create function public.admin_pin_home(p_topic uuid,p_expected uuid)
returns void language plpgsql security definer set search_path='' as $$
declare old_id uuid;
begin
 if auth.uid() is null or not public.is_siseon_admin() then raise insufficient_privilege; end if;
 select topic into old_id from private.home_feature for update;
 if old_id is not null and not exists(select from public.topic_candidates where id=old_id and status='approved' and published_at<=now() and expires_at>now()) then old_id:=null; end if;
 if old_id is distinct from p_expected then raise exception 'pin_changed'; end if;
 if p_topic is not null and not exists(select from public.topic_candidates where id=p_topic and status='approved' and published_at<=now() and expires_at>now()) then raise exception 'not_live'; end if;
 update private.home_feature set topic=p_topic where singleton;
 insert into public.admin_audit_log(actor_id,action,target,reason)
 values(auth.uid(),case when p_topic is null then '메인 고정 해제' else '메인 대표 고정' end,coalesce(p_topic,old_id)::text,'홈 대표 안건 변경');
end $$;
revoke all on function public.admin_pin_home(uuid,uuid) from public,anon;
grant execute on function public.admin_pin_home(uuid,uuid) to authenticated;

create function public.service_home_slots(p_pool uuid[],p_photos uuid[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 h timestamptz:=date_trunc('hour',now()); pinned uuid; ids uuid[]; selected uuid[]; pick uuid; i int;
begin
 select f.topic into pinned from private.home_feature f join public.topic_candidates t on t.id=f.topic
 where t.status='approved' and t.published_at<=now() and t.expires_at>now();
 select array_agg(id order by published_at desc,id) into ids from public.topic_candidates
 where id=any(p_pool) and status='approved' and published_at<=now() and expires_at>now();
 if ids is null then return jsonb_build_object('slots','[]'::jsonb); end if;
 select slots into selected from private.home_placement where bucket=h and pool=ids and photos=p_photos and slots[1]=coalesce(pinned,ids[1]);
 if selected is null then
  selected:=array[coalesce(pinned,ids[1])];
  for i in 1..3 loop
   with candidates as (
    select t.id,t.category,t.published_at,
     case when i=1 then (select count(*) from public.topic_votes v where v.topic_id=t.id and v.created_at>=now()-interval '24 hours' and v.created_at<=now())
          when i=2 then (select count(*) from public.issue_comments c join public.issue_posts p on p.id=c.post_id where p.topic_id=t.id and p.status='published' and c.status='published' and c.created_at>=now()-interval '24 hours' and c.created_at<=now())
          else 0 end as score
    from public.topic_candidates t where t.id=any(ids) and t.id<>all(selected)
    order by t.published_at desc,t.id limit case when i=3 then 10 else 100 end
   )
   select c.id into pick from candidates c
   order by c.score desc,
    case when i=3 then (select count(*) from private.home_placement l where l.bucket<h and l.bucket>=h-interval '7 days' and c.id=any(l.slots)) end,
    (c.id=any(p_photos)) desc,
    exists(select from public.topic_candidates x where x.id=any(selected) and x.category=c.category),
    c.published_at desc,c.id limit 1;
   exit when pick is null;
   selected:=array_append(selected,pick);
  end loop;
  insert into private.home_placement(bucket,pool,photos,slots) values(h,ids,p_photos,selected)
    on conflict(bucket) do update set pool=excluded.pool,photos=excluded.photos,slots=excluded.slots;
  delete from private.home_placement where bucket<h-interval '7 days';
 end if;
 return jsonb_build_object('slots',selected,'pinned',pinned);
end $$;
revoke all on function public.service_home_slots(uuid[],uuid[]) from public,anon,authenticated;
grant execute on function public.service_home_slots(uuid[],uuid[]) to service_role;
