-- A Plan holds one cover photo. The column names an object in the private
-- bucket, inside that Plan's own folder. Only the service role reads or writes
-- it: no browser role holds a grant on the column, and the bytes leave through
-- GET /api/plans/[id]/cover, which asks for a live member seat or the current
-- invite token. Only the host sets or removes the cover, through set_plan_cover.
begin;

alter table public.plans
  add column cover_object_key text
  constraint plans_cover_object_key_shape check (
    cover_object_key is null
    or cover_object_key ~ ('^plan-covers/' || id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$')
  );

revoke all (cover_object_key) on table public.plans from public, anon, authenticated;

create function public.set_plan_cover(
  p_plan_id uuid,
  p_token_hash text,
  p_cover_object_key text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_previous text;
  v_host uuid;
  v_member uuid;
begin
  if public._social_plan_is_bound(p_plan_id) then return jsonb_build_object('error','forbidden'); end if;
  select cover_object_key into v_previous from public.plans where id = p_plan_id for update;
  if not found then return jsonb_build_object('error','forbidden'); end if;
  -- The host is the earliest live seat, the rule lib/planStore.ts reads a role by.
  select id into v_host from public.plan_crew_members
    where plan_id = p_plan_id and membership_revoked_at is null order by joined_at, id limit 1;
  select id into v_member from public.plan_crew_members
    where plan_id = p_plan_id and token_hash = p_token_hash and membership_revoked_at is null;
  if v_member is null or v_member is distinct from v_host then
    return jsonb_build_object('error','forbidden');
  end if;
  if p_cover_object_key is not null and p_cover_object_key !~
    ('^plan-covers/' || p_plan_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$') then
    return jsonb_build_object('error','invalid');
  end if;
  update public.plans set cover_object_key = p_cover_object_key where id = p_plan_id;
  return jsonb_build_object('coverObjectKey', p_cover_object_key, 'previousObjectKey', v_previous);
end;
$$;
revoke all on function public.set_plan_cover(uuid,text,text) from public, anon, authenticated;
grant execute on function public.set_plan_cover(uuid,text,text) to service_role;

commit;
