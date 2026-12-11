create function public.replace_plan_route_with_details_atomic(
  p_plan_id uuid,
  p_token_hash text,
  p_expected_route_revision integer,
  p_stops jsonb,
  p_context jsonb,
  p_grounded_upgrade boolean,
  p_title text,
  p_start_time timestamptz
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  result text;
begin
  result := public.replace_plan_route_atomic(p_plan_id, p_token_hash, p_expected_route_revision,
    p_stops, p_context, p_grounded_upgrade);
  if result <> 'ok' then return result; end if;

  update public.plans set title = p_title, start_time = p_start_time where id = p_plan_id;
  return 'ok';
end;
$$;

revoke all on function public.replace_plan_route_with_details_atomic(uuid,text,integer,jsonb,jsonb,boolean,text,timestamptz) from public, anon, authenticated;
grant execute on function public.replace_plan_route_with_details_atomic(uuid,text,integer,jsonb,jsonb,boolean,text,timestamptz) to service_role;
