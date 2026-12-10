-- 0316: Close four privilege gaps left in production after 0303 and 0306.
-- Captain applies. Agents ship SQL only.
--
-- 1. posthog_reader exists only in production. A default ACL gives it SELECT on
--    every new public table, so it can read deletion copies, retired handles,
--    illegal-content evidence and the price snapshot archive. RLS shows it no row
--    today, but one permissive policy would leak them. The guard skips databases
--    without the role. The default ACL and its grant on plans stay.
-- 2. The default ACL also gave service_role every privilege on
--    profile_cover_illegal_evidence. 0303 meant it to be append-only evidence.
--    The app only reads and inserts it. 0306 archives it in a security definer
--    function owned by postgres, which keeps its own privileges.
-- 3. stamp_profile_tombstone_on_auth_user_delete() lost its trigger in 0306 and
--    writes account_retention_ledger, which 0306 dropped. Nothing calls it.
-- 4. The 3-argument review_social_story rejects a reported Story with no
--    illegal-content category. 0303 replaced it with the 4-argument form, and the
--    app calls only that form.
--
-- Additive for the app: it calls no dropped function and needs no revoked privilege.
--
-- Reverse: supabase/migrations/rollback/20261210120000_0316_post_0306_privilege_cleanup_rollback.sql

begin;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    revoke all on table
      public.deleted_account_records,
      public.retired_handles,
      public.profile_cover_illegal_evidence,
      public.price_snapshots,
      public.price_snapshot_rows
    from posthog_reader;
  end if;
end;
$$;

revoke update, delete, truncate, references, trigger
  on table public.profile_cover_illegal_evidence from service_role;
grant select, insert on table public.profile_cover_illegal_evidence to service_role;

drop function public.stamp_profile_tombstone_on_auth_user_delete();

drop function public.review_social_story(uuid, text, integer);

commit;
