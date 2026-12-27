-- Each occurrence has a single write revision. Personal data follows the account FK, not the host.
create table pubmax_private.outing_clubs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users(id) on delete cascade
);
create table pubmax_private.outing_dates (
  id text primary key,
  club_id uuid not null references pubmax_private.outing_clubs(id) on delete cascade,
  nonce uuid not null,
  position integer not null check (position between 1 and 12),
  revision bigint not null default 0,
  info jsonb not null,
  starts_at timestamptz not null,
  expires_at timestamptz not null,
  unique(club_id, nonce, position),
  check (id = info #>> '{date,id}' and club_id::text = info #>> '{date,host}'),
  check (expires_at <= starts_at + interval '38 days')
);
create index outing_dates_expiry on pubmax_private.outing_dates(expires_at);
create index outing_dates_start on pubmax_private.outing_dates(starts_at);
create table pubmax_private.outing_guests (
  outing_id text not null references pubmax_private.outing_dates(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  member_id uuid not null,
  position integer not null,
  payload jsonb not null,
  primary key(outing_id, user_id),
  unique(outing_id, member_id),
  check (member_id::text = payload->>'id' and member_id::text = payload #>> '{party,id}')
);
create index outing_guest_dates on pubmax_private.outing_guests(user_id, outing_id);
create table pubmax_private.outing_follows (
  club_id uuid not null references pubmax_private.outing_clubs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  subscription uuid not null unique default gen_random_uuid(),
  primary key(club_id, user_id)
);
create index outing_follows_by_account on pubmax_private.outing_follows(user_id);
create table pubmax_private.outing_publishers (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references pubmax_private.outing_clubs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  invited_at text not null,
  enabled boolean not null default false,
  foreign key (invited_at,user_id) references pubmax_private.outing_guests(outing_id,user_id) on delete cascade,
  unique (club_id,user_id)
);
create index outing_publisher_dates on pubmax_private.outing_publishers(invited_at,user_id);
alter table pubmax_private.outing_publishers enable row level security;
revoke all on pubmax_private.outing_publishers from public, anon, authenticated;
create index outing_notices_due on pubmax_private.outing_dates (((info->>'scheduled')::bigint))
  where info->>'scheduled' is not null;
alter table pubmax_private.outing_dates enable row level security;
alter table pubmax_private.outing_guests enable row level security;
alter table pubmax_private.outing_clubs enable row level security;
alter table pubmax_private.outing_follows enable row level security;
revoke all on pubmax_private.outing_dates, pubmax_private.outing_guests,
  pubmax_private.outing_clubs, pubmax_private.outing_follows from public, anon, authenticated;

-- A deleted guest must never be restored by a stale request. Keep checked-in seats occupied anonymously.
create function pubmax_private.forget_outing_guest() returns trigger language plpgsql security definer
set search_path = '' as $$
declare arrived boolean;
begin
  select exists (select from jsonb_array_elements(old.payload #> '{party,seats}') s where s->>'arrived' is not null)
    into arrived;
  update pubmax_private.outing_dates set revision = revision + 1,
    info = case when arrived then jsonb_set(info, '{occupied}',
      to_jsonb(coalesce((info->>'occupied')::integer,0) + (old.payload #>> '{party,size}')::integer))
      else info end
    where id = old.outing_id;
  return old;
end $$;
revoke all on function pubmax_private.forget_outing_guest() from public, anon, authenticated;
create trigger forget_outing_guest after delete on pubmax_private.outing_guests
  for each row execute function pubmax_private.forget_outing_guest();

-- Derive exclusions from live accounts. Never copy the social graph into a registration.
create function pubmax_private.outing_blocks(p_date text) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_array(a.member_id,b.member_id) order by a.member_id,b.member_id),'[]')
  from pubmax_private.outing_guests a
  join public.profiles pa on pa.user_id=a.user_id
  join public.social_blocks block on block.blocker_profile_id=pa.id
  join public.profiles pb on pb.id=block.blocked_profile_id
  join pubmax_private.outing_guests b on b.user_id=pb.user_id and b.outing_id=a.outing_id
  where a.outing_id=p_date
$$;
revoke all on function pubmax_private.outing_blocks(text) from public, anon, authenticated;

-- The server resolves the bearer token. The browser never supplies the account or a saved roster.
create function public.outing_store(p_op text, p_user uuid default null, p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id text := p_data->>'id';
  v_club uuid := (p_data->>'club')::uuid;
  v_sources uuid[];
  v_member uuid;
  v_info jsonb;
  v_item record;
  v_owner boolean;
  v_end timestamptz;
  v_result jsonb;
begin
  if p_op = 'purge' then
    -- Lock the occurrence first, just as a user change does. A failure rolls back the receipt too.
    for v_item in select id,info,starts_at from pubmax_private.outing_dates
      where info->>'scheduled' is not null and (info->>'scheduled')::bigint <= extract(epoch from now())*1000
      order by (info->>'scheduled')::bigint limit 500 for update skip locked loop
      if v_item.starts_at > now() and v_item.info #>> '{date,cancelled}'='false' then
        update pubmax_private.outing_guests set payload=jsonb_set(payload,'{delivered}',v_item.info #> '{date,revision}')
          where outing_id=v_item.id and payload->>'reminder'='true' and payload #>> '{party,status}'='confirmed'
          and payload->'delivered' is distinct from v_item.info #> '{date,revision}';
      end if;
      update pubmax_private.outing_dates set revision=revision+1,info=jsonb_set(info,'{scheduled}','null') where id=v_item.id;
    end loop;
    delete from pubmax_private.outing_dates where id in (
      select id from pubmax_private.outing_dates where expires_at <= now() order by expires_at limit 500 for update skip locked);
    delete from pubmax_private.outing_clubs c where not exists (
      select from pubmax_private.outing_dates d where d.club_id = c.id);
    return 'true';
  end if;
  if v_club is not null and p_op in ('home','subscription','calendar') then
    select array_prepend(v_club,array(select c.id from pubmax_private.outing_publishers p
      join pubmax_private.outing_clubs c on c.owner_id=p.user_id
      join pubmax_private.outing_dates d on d.id=p.invited_at
      where p.club_id=v_club and p.enabled and d.expires_at>now())) into v_sources;
  end if;
  if p_op = 'calendar' then
    if not exists (select from pubmax_private.outing_clubs where id = v_club)
      or (p_data->>'subscription' is not null and not exists (select from pubmax_private.outing_follows
      where club_id = v_club and subscription::text = p_data->>'subscription')) then return null; end if;
    return (select coalesce(jsonb_agg(info->'card' order by starts_at), '[]') from pubmax_private.outing_dates
      where club_id = any(v_sources) and expires_at > now() and info #>> '{date,visibility}' = 'public');
  end if;
  if p_user is null and (p_op <> 'home' or v_club is null) then return null; end if;
  if p_op = 'publisher' then
    perform 1 from pubmax_private.outing_dates where id=v_id and club_id=v_club for update;
    if not found then return 'false'; end if;
    insert into pubmax_private.outing_publishers(club_id,user_id,invited_at)
      select c.id,g.user_id,d.id from pubmax_private.outing_clubs c
      join pubmax_private.outing_dates d on d.club_id=c.id
      join pubmax_private.outing_guests g on g.outing_id=d.id
      where c.id=v_club and c.owner_id=p_user and d.id=v_id and d.expires_at>now()
        and d.info #>> '{date,cancelled}'='false' and g.user_id<>p_user
        and g.member_id=(p_data->>'member')::uuid and g.payload #>> '{party,status}'='confirmed'
      on conflict (club_id,user_id) do update set invited_at=excluded.invited_at;
    return to_jsonb(found);
  end if;
  if p_op = 'publish' then
    update pubmax_private.outing_publishers p set enabled=(p_data->>'enabled')::boolean
      where club_id=v_club and user_id=p_user and exists (
        select from pubmax_private.outing_dates d where d.id=p.invited_at and d.expires_at>now());
    return to_jsonb(found);
  end if;
  if p_op = 'revokePublisher' then
    delete from pubmax_private.outing_publishers p using pubmax_private.outing_clubs c
      where c.id=v_club and p.club_id=c.id and c.owner_id=p_user and p.id=(p_data->>'publisher')::uuid;
    return to_jsonb(found);
  end if;
  if p_op = 'subscription' then
    if (p_data->>'enabled')::boolean then
      insert into pubmax_private.outing_follows(club_id,user_id) select id, p_user from pubmax_private.outing_clubs
        where id=v_club on conflict do nothing;
    else
      delete from pubmax_private.outing_follows where club_id=v_club and user_id=p_user;
    end if;
    p_op := 'home';
  end if;
  if p_op = 'home' then
    return jsonb_build_object(
      'mine', (select coalesce(jsonb_agg(d.info->'card' order by d.starts_at), '[]')
        from pubmax_private.outing_dates d join pubmax_private.outing_guests g on g.outing_id=d.id
        where v_club is null and g.user_id=p_user and g.payload->>'listed'='true' and d.expires_at>now()),
      'publicDates', (select coalesce(jsonb_agg(card order by starts_at), '[]')
        from (select info->'card' as card, starts_at from pubmax_private.outing_dates
          where (v_club is null or club_id=any(v_sources)) and starts_at>now() and expires_at>now()
          and info #>> '{date,visibility}'='public' and info #>> '{date,cancelled}'='false'
          order by starts_at limit 100) upcoming),
      'subscription', (select subscription from pubmax_private.outing_follows where user_id=p_user and club_id=v_club),
      'past', (select coalesce(jsonb_agg(card order by starts_at desc),'[]') from (
        select info->'card' card,starts_at from pubmax_private.outing_dates
        where club_id=any(v_sources) and (info->>'end')::bigint <= extract(epoch from now())*1000 and expires_at>now()
          and info #>> '{date,visibility}'='public' and info #>> '{date,cancelled}'='false'
        order by starts_at desc limit 20) recent),
      'canFollow', exists(select from pubmax_private.outing_clubs where id=v_club))
      || case when p_user is null then '{}'::jsonb else jsonb_build_object(
      'publishing', (select p.enabled from pubmax_private.outing_publishers p
        join pubmax_private.outing_dates d on d.id=p.invited_at where p.club_id=v_club and p.user_id=p_user and d.expires_at>now()),
      'publishers', (select jsonb_agg(jsonb_build_object('id',p.id,'name',g.payload #>> '{person,names,0}','enabled',p.enabled))
        from pubmax_private.outing_publishers p join pubmax_private.outing_clubs c on c.id=p.club_id
        join pubmax_private.outing_guests g on g.outing_id=p.invited_at and g.user_id=p.user_id
        where c.owner_id=p_user and p.club_id=v_club)) end;
  end if;
  if p_op = 'create' then
    insert into pubmax_private.outing_clubs(owner_id) values (p_user) on conflict do nothing;
    select id into strict v_club from pubmax_private.outing_clubs where owner_id=p_user for update;
    select id into v_id from pubmax_private.outing_dates where club_id=v_club and nonce=(p_data->>'nonce')::uuid
      order by position limit 1;
    if v_id is null then
      for v_item in select value as item, ordinality as n from jsonb_array_elements(p_data->'dates') with ordinality loop
        v_info := jsonb_set(jsonb_set(v_item.item->'info','{date,host}',to_jsonb(v_club)), '{card,club}',to_jsonb(v_club));
        v_id := coalesce(v_id,v_info #>> '{date,id}');
        insert into pubmax_private.outing_dates(id,club_id,nonce,position,info,starts_at,expires_at)
        values (v_info #>> '{date,id}',v_club,(p_data->>'nonce')::uuid,v_item.n,v_info,
          (v_info #>> '{date,start}')::timestamptz, to_timestamp((v_info->>'end')::double precision/1000) + interval '30 days');
        insert into pubmax_private.outing_guests values
          (v_info #>> '{date,id}',p_user,(v_info->>'owner')::uuid,1,v_item.item #> '{guests,0}');
      end loop;
    end if;
    return to_jsonb(v_id);
  end if;
  if p_op = 'load' then
    select jsonb_build_object('info',d.info,'version',d.revision,
      'blocks',pubmax_private.outing_blocks(d.id),
      'actor',(select member_id from pubmax_private.outing_guests where outing_id=d.id and user_id=p_user),
      'guests',(select jsonb_agg(payload order by position) from pubmax_private.outing_guests where outing_id=d.id),
      'returning',case when c.owner_id=p_user and d.info #>> '{date,cancelled}'='false' then
        (select count(*) from pubmax_private.outing_guests g where g.outing_id=d.id and g.user_id<>p_user
          and g.payload #>> '{party,seats,0,arrived}' is not null and exists (
            select from pubmax_private.outing_guests old join pubmax_private.outing_dates prior on prior.id=old.outing_id
            where old.user_id=g.user_id and prior.club_id=c.id and prior.expires_at>now()
            and prior.expires_at-interval '30 days' <= d.starts_at and prior.info #>> '{date,cancelled}'='false'
            and old.payload #>> '{party,seats,0,arrived}' is not null)) else 0 end)
      into v_result from pubmax_private.outing_dates d join pubmax_private.outing_clubs c on c.id=d.club_id
      where d.id=v_id and d.expires_at>now();
    return v_result;
  end if;
  if p_op = 'forget' then
    select c.owner_id=p_user into v_owner from pubmax_private.outing_dates d join pubmax_private.outing_clubs c on c.id=d.club_id
      where d.id=v_id for update of d;
    if v_owner then
      delete from pubmax_private.outing_dates where id=v_id and
        (info #>> '{date,cancelled}'='true' or (info->>'end')::bigint <= extract(epoch from now())*1000);
    else
      delete from pubmax_private.outing_guests where outing_id=v_id and user_id=p_user;
    end if;
    return to_jsonb(found);
  end if;
  if p_op <> 'commit' then raise exception 'Unknown outing operation'; end if;
  v_info := p_data->'info';
  v_end := to_timestamp((v_info->>'end')::double precision/1000);
  update pubmax_private.outing_dates set info=v_info, revision=revision+1,
    starts_at=(v_info #>> '{date,start}')::timestamptz, expires_at=case
      when v_info #>> '{date,cancelled}'='true' then least(expires_at,now()+interval '30 days')
      else v_end+interval '30 days' end
    where id=v_id and revision=(p_data->>'version')::bigint and expires_at>now()
      and info->>'owner'=v_info->>'owner'
      and pubmax_private.outing_blocks(v_id)=coalesce(p_data->'blocks','[]'::jsonb);
  if not found then return 'false'; end if;
  for v_item in select value as item, ordinality as n from jsonb_array_elements(p_data->'guests') with ordinality loop
    v_member := (v_item.item->>'id')::uuid;
    update pubmax_private.outing_guests set position=v_item.n,payload=v_item.item
      where outing_id=v_id and member_id=v_member and (position<>v_item.n or payload<>v_item.item);
    if not found and not exists(select from pubmax_private.outing_guests where outing_id=v_id and member_id=v_member) then
      if v_member<>(p_data->>'actor')::uuid then raise exception 'Unknown participant'; end if;
      insert into pubmax_private.outing_guests values (v_id,p_user,v_member,v_item.n,v_item.item);
    end if;
  end loop;
  delete from pubmax_private.outing_publishers p using pubmax_private.outing_guests g
    where p.invited_at=v_id and g.outing_id=v_id and g.user_id=p.user_id
      and (p_data #>> '{info,date,cancelled}'='true' or g.payload #>> '{party,status}' is distinct from 'confirmed');
  return 'true';
end $$;
revoke all on function public.outing_store(text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.outing_store(text,uuid,jsonb) to service_role;
