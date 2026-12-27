-- Rollback 0329: permit owner-bound GoTrue password updates without an app proof.
--
-- COST. A copied valid session can again set an attacker-selected password
-- directly through GoTrue, bypass the current-password check, and use that
-- password to mint fresh sessions. Any unspent proofs are discarded.

begin;

drop trigger if exists guard_account_password_change on auth.users;
drop function if exists pubmax_private.guard_account_password_change();
drop function if exists public.authorize_account_password_change(uuid, uuid, text, uuid);
drop table if exists pubmax_private.account_password_change_proofs;

commit;
