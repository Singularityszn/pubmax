-- 0323 rollback: removes the analytics_export views and the posthog_reader role.
--
-- Cost: the PostHog Postgres source stops syncing and its connection fails,
-- because the role and its password are gone. No app data moves.
-- The role does not get back the grant on plans or the default ACL on public
-- that it held before 0323. Those reads were never meant.

begin;

drop view analytics_export.pint_drops_daily;
drop view analytics_export.plans_daily;
drop view analytics_export.account_activity_days;
drop schema analytics_export;
drop role posthog_reader;

commit;
