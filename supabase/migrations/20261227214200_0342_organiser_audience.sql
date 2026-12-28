-- Subscribers belong to the organiser across dates. An RSVP never creates a subscription.
create table pubmax_private.organiser_reviews (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  ticket uuid,
  proof text,
  expires_at timestamptz,
  last_send timestamptz,
  remaining uuid[]
);
create table pubmax_private.organiser_subscribers (
  owner_id uuid not null references pubmax_private.organiser_reviews(owner_id) on delete cascade,
  address_key bytea not null,
  address text,
  name text,
  source text,
  opt_out uuid unique default gen_random_uuid(),
  changed_at timestamptz not null default now(),
  primary key (owner_id, address_key),
  check ((address is null and name is null and source is null and opt_out is null)
    or (address is not null and name is not null and source is not null and opt_out is not null
        and length(address) between 3 and 254 and length(name)<=60 and length(trim(source)) between 1 and 80))
);
alter table pubmax_private.organiser_reviews enable row level security;
alter table pubmax_private.organiser_subscribers enable row level security;
revoke all on pubmax_private.organiser_reviews, pubmax_private.organiser_subscribers from public, anon, authenticated;

create function public.organiser_audience(p_op text, p_user uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid;
  v_label text;
  v_review pubmax_private.organiser_reviews%rowtype;
  v_proof text;
  v_ticket uuid;
  v_count integer;
  v_rows jsonb;
  v_tokens uuid[];
begin
  if p_op='unsubscribe' then
    select owner_id into v_owner from pubmax_private.organiser_subscribers where opt_out=(p_data->>'token')::uuid;
    if found then
      -- Serialise with imports. Invalidate unconfirmed previews, but let an active run skip this recipient.
      update pubmax_private.organiser_reviews set ticket=case when remaining is not null then ticket end
        where owner_id=v_owner;
      update pubmax_private.organiser_subscribers set address=null,name=null,source=null,opt_out=null,changed_at=now()
        where owner_id=v_owner and opt_out=(p_data->>'token')::uuid;
    end if;
    return 'true';
  end if;

  -- Recheck the owner on every operation, including each individual delivery.
  select d.info #>> '{card,organiser}' into v_label
    from pubmax_private.outing_dates d join pubmax_private.outing_clubs c on c.id=d.club_id
    join pubmax_private.outing_guests g on g.outing_id=d.id and g.user_id=c.owner_id
    where d.id=p_data->>'id' and c.owner_id=p_user and d.expires_at>now()
      and d.info #>> '{date,cancelled}'='false' and g.member_id::text=d.info->>'owner'
      and g.payload #>> '{party,status}'='confirmed' for share of d,c,g;
  if not found or v_label is null then return null; end if;

  if p_op='recipient' then
    return (select to_jsonb(address) from pubmax_private.organiser_subscribers
      where owner_id=p_user and opt_out=(p_data->>'recipient')::uuid);
  end if;
  if p_op='export' then
    return (select coalesce(jsonb_agg(jsonb_build_object('address',address,'name',name) order by address),'[]')
      from pubmax_private.organiser_subscribers where owner_id=p_user and address is not null);
  end if;
  if p_op='status' then
    return (select jsonb_build_object('count',count(*)) from pubmax_private.organiser_subscribers
      where owner_id=p_user and address is not null);
  end if;
  insert into pubmax_private.organiser_reviews(owner_id) values(p_user) on conflict do nothing;
  select * into strict v_review from pubmax_private.organiser_reviews where owner_id=p_user for update;
  v_proof := jsonb_build_array(p_data->>'id',v_label,p_data->>'hash')::text;
  select count(*) into v_count from pubmax_private.organiser_subscribers where owner_id=p_user and address is not null;

  if p_op in ('preview','previewSend') then
    v_ticket := gen_random_uuid();
    update pubmax_private.organiser_reviews set ticket=v_ticket,proof=v_proof,
      expires_at=now()+interval '10 minutes',remaining=null where owner_id=p_user;
    if p_op='previewSend' then
      return jsonb_build_object('count',v_count,'token',v_ticket,'organiser',v_label,
        'limited',coalesce(v_review.last_send>now()-interval '24 hours',false));
    end if;
    -- Return only the submitted rows that could change this list. A tombstone always wins.
    with changes as (
      select row, s.address is not null as present, row->>'permission'='withdrawn' as withdrawn
      from jsonb_array_elements(p_data->'rows') row
      left join pubmax_private.organiser_subscribers s on s.owner_id=p_user
        and s.address_key=sha256(convert_to(p_user::text || (row->>'address'),'UTF8'))
      where s.owner_id is null or s.address is not null
    )
    select coalesce(jsonb_agg(row),'[]'),v_count+count(*) filter(where not present and not withdrawn)
      -count(*) filter(where present and withdrawn) into v_rows,v_count from changes;
    if v_count>500 then return '{"full":true}'; end if;
    return jsonb_build_object('count',v_count,'token',v_ticket,'rows',v_rows);
  end if;
  if v_review.ticket is null or v_review.ticket is distinct from (p_data->>'token')::uuid
    or v_review.proof is distinct from v_proof or v_review.expires_at<=now() then return '{"stale":true}'; end if;
  if p_op='import' then
    insert into pubmax_private.organiser_subscribers as s(owner_id,address_key,address,name,source,opt_out)
      select p_user,sha256(convert_to(p_user::text || address,'UTF8')),
        case when permission='subscribed' then address end,case when permission='subscribed' then name end,
        case when permission='subscribed' then source end,case when permission='subscribed' then gen_random_uuid() end
      from jsonb_to_recordset(p_data->'rows') r(address text,name text,source text,permission text)
      on conflict(owner_id,address_key) do update set address=excluded.address,name=excluded.name,
        source=excluded.source,opt_out=case when excluded.address is not null then s.opt_out end,changed_at=now()
        where s.address is not null;
    update pubmax_private.organiser_reviews set ticket=null,proof=null where owner_id=p_user;
    select count(*) into v_count from pubmax_private.organiser_subscribers where owner_id=p_user and address is not null;
    if v_count>500 then raise exception 'Audience full'; end if;
    return jsonb_build_object('count',v_count);
  end if;
  if p_op='send' then
    v_tokens := v_review.remaining;
    if v_tokens is null then
      if v_count=0 or v_review.last_send>now()-interval '24 hours' then return '{"stale":true}'; end if;
      select array_agg(opt_out order by address) into v_tokens from pubmax_private.organiser_subscribers
        where owner_id=p_user and address is not null;
    end if;
    -- Each ticket can reserve one bounded batch once. No retry after an ambiguous provider answer.
    v_ticket := case when cardinality(v_tokens)>5 then gen_random_uuid() end;
    update pubmax_private.organiser_reviews set ticket=v_ticket,
      last_send=case when remaining is null then now() else last_send end,
      remaining=case when v_ticket is not null then v_tokens[6:] end where owner_id=p_user;
    return jsonb_build_object('recipients',v_tokens[1:5],'next',v_ticket,'organiser',v_label);
  end if;
  return null;
end $$;
revoke all on function public.organiser_audience(text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.organiser_audience(text,uuid,jsonb) to service_role;
