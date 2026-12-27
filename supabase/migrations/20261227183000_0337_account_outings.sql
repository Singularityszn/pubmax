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

-- The server resolves the bearer token. The browser never supplies the account or a saved roster.
create function public.outing_store(p_op text, p_user uuid default null, p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id text := p_data->>'id';
  v_club uuid := (p_data->>'club')::uuid;
  v_member uuid;
  v_info jsonb;
  v_item record;
  v_owner boolean;
  v_end timestamptz;
  v_result jsonb;
begin
  if p_op = 'purge' then
    delete from pubmax_private.outing_dates where id in (
      select id from pubmax_private.outing_dates where expires_at <= now() order by expires_at limit 500 for update skip locked);
    delete from pubmax_private.outing_clubs c where not exists (
      select from pubmax_private.outing_dates d where d.club_id = c.id);
    return 'true';
  end if;
  if p_op = 'calendar' then
    if not exists (select from pubmax_private.outing_clubs where id = v_club)
      or (p_data->>'subscription' is not null and not exists (select from pubmax_private.outing_follows
      where club_id = v_club and subscription::text = p_data->>'subscription')) then return null; end if;
    return (select coalesce(jsonb_agg(info->'card' order by starts_at), '[]') from pubmax_private.outing_dates
      where club_id = v_club and expires_at > now() and info #>> '{date,visibility}' = 'public');
  end if;
  if p_user is null then return null; end if;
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
          where (v_club is null or club_id=v_club) and starts_at>now() and expires_at>now()
          and info #>> '{date,visibility}'='public' and info #>> '{date,cancelled}'='false'
          order by starts_at limit 100) upcoming),
      'subscription', (select subscription from pubmax_private.outing_follows where user_id=p_user and club_id=v_club),
      'canFollow', exists(select from pubmax_private.outing_clubs where id=v_club));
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
      and info->>'owner'=v_info->>'owner';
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
  return 'true';
end $$;
revoke all on function public.outing_store(text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.outing_store(text,uuid,jsonb) to service_role;
