-- Existing newer cities and areas remain, but later updates to those rows fail
-- until their city and area satisfy the restored checks.
alter table public.night_profiles
  drop constraint night_profiles_city_id_check,
  drop constraint night_profiles_night_area_check,
  add constraint night_profiles_city_id_check check (
    city_id in ('london','manchester','liverpool','oxford','durham','glasgow','bristol','cambridge','bath')
  ) not valid,
  add constraint night_profiles_night_area_check check (
    night_area is null or night_area in (
      'clapham','victoria','piccadilly-soho','canary-wharf','barnes','chiswick',
      'shoreditch','camden','brixton','bermondsey-london-bridge','kings-cross','islington',
      'dalston','peckham','greenwich','hammersmith','balham','marylebone','richmond','putney'
    )
  ) not valid;
