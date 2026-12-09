-- Cost: removes all listing RSVP answers and counts. Plan RSVPs are unchanged.
begin;
drop function public.listing_going_counts(text[]);
drop function public.read_listing_rsvps(text[], uuid[]);
drop table public.listing_rsvps;
drop function pubmax_private.listing_rsvp_updated_at();
drop function pubmax_private.rls_listing_rsvp_mate(uuid);
commit;
