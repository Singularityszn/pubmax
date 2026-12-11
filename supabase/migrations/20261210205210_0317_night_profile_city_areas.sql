alter table public.night_profiles
  drop constraint night_profiles_city_id_check,
  drop constraint night_profiles_night_area_check,
  add constraint night_profiles_city_id_check
    check (city_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  add constraint night_profiles_night_area_check
    check (night_area is null or night_area ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
