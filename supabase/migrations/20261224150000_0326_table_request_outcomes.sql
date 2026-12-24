-- What the pub did with a table request, and whether the group came.
-- Apply only on the captain's instruction.
begin;

alter table public.table_requests
  add column outcome text,
  add column outcome_at timestamptz,
  add constraint table_requests_outcome_check
    check (outcome in ('accepted', 'declined', 'came', 'missed')),
  add constraint table_requests_outcome_stamp_check
    check ((outcome is null) = (outcome_at is null));

create index table_requests_came_idx
  on public.table_requests (venue_id, requested_date) where outcome = 'came';

-- The only writer. A second tap from an old screen changes nothing, and
-- nobody has come before the day itself in London.
create function public.answer_table_request(
  p_id uuid, p_venue_ids text[], p_from text, p_to text
) returns setof public.table_requests
language sql security definer set search_path = '' as $$
  update public.table_requests
  set outcome = p_to, outcome_at = now()
  where id = p_id and venue_id = any (p_venue_ids) and delivery = 'emailed'
    and outcome is not distinct from p_from
    and (p_to in ('accepted', 'declined')
      or (p_to in ('came', 'missed') and outcome is distinct from 'declined'
        and requested_date <= (now() at time zone 'Europe/London')::date))
  returning *;
$$;
revoke all on function public.answer_table_request(uuid, text[], text, text)
  from public, anon, authenticated;
grant execute on function public.answer_table_request(uuid, text[], text, text) to service_role;

commit;
