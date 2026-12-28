# ADR 0011: Venue operator rail (shipped core, gaps named)

## Status

Accepted (design track for remaining gaps; no Social or Stripe scope)

## Context

Wayfinder §3.5 still labels the venue operator rail “Entirely MISSING.” The
codebase already ships a claim → review → proposal path. Soft-launch strategy
needs an honest contract: what operators can do today, what stays captain-only,
and what must not be built yet (payments theatre, city splash).

## Decision

**Shipped core (do not rebuild):**

- Domain: `lib/venueOperators.ts` (`validateOperatorClaim`, pending → verified /
  rejected / revoked)
- Store: `lib/venueOperatorsStore.ts`
- Claim API: `app/api/venue-operators/claim/route.ts`
- Correction proposals: `lib/operatorProposals.ts`, `app/api/operator-proposals`
- Pub surface: `components/operators/OperatorRailPanel.tsx` on ledger pages and,
  behind "Run this pub?", in the venue sheet's pub fold
- Published facts: an accepted proposal publishes one operator fact
  (`lib/operatorFactsStore.ts`, migration 0217), shown as "From the pub" on
  the venue sheet and, when dated for tonight, on Tonight. The fact changes
  no rank, pin colour, price band or order
- Approved prices: an accepted drink price also sets the pub's menu price and
  its pint on the map ([ADR 0010](0010-community-price-trust.md), 25 December
  2026 amendment)
- Admin review: `app/admin/AdminClient.tsx`
- Certification: `docs/WRITE_SURFACE_CERTIFICATION.md`

**Still out of scope for Horizon 0–1:**

- Automatic ownership verification (owner / moderator review remains the gate)
- Proposals overwriting trusted venue facts without admin review. The one
  thing a pub publishes without review is its own deal for one day (see the
  amendment below), and that is not a venue fact we hold
- Merchant checkout, tabs-as-debt, or Stripe Connect
- Marketing non-London packs off operator claims

**Horizon 2 direction (design only until London density proves out):**

- Verified operators correct hours / menus and respond to price disputes
- Operator responses never invent community-price authority; ADR 0010 stays
  the map gate, and only an approved price passes it

## Consequences

- Agents extend the existing rail; they do not greenfield a second claim system
- Wayfinder §3.5 should be updated by captains to “partial / shipped core”
- Anti-goals in `AGENTS.md` and `docs/plans/PLG_STRATEGY.md` forbid payments
  theatre before venue trust density

## Amendment, 27 December 2026: a pub's own deal for one day shows at once

**Status:** Accepted on 28 December 2026.

**Why.** A deal for tonight is worth nothing tomorrow. Review before
publication means a person must open the admin console before the night
starts, and nothing tells that person a deal is waiting. A deal sent at 16:00
for 17:00 can miss its own night.

**What changes.** When a verified operator sends an offer that carries the one
day it is on, the create request accepts it with the same decision a moderator
makes (`publishesAtOnce` in `lib/operatorProposals.ts`). The deal shows at
once under "From the pub", with its day, in the pub's own words. Moderation
moves after the fact: the admin queue lists every such deal that is on now or
to come, and a moderator takes one down with a reason the pub reads. The pub
ends its own deal at once on its page.

**What does not change.**

- A price, a correction, a response, an event, a table or room opening and a deal with no day keep
  review before publication.
- The deal is words. It writes no price row, so it cannot overwrite a price we
  observed, set a pin, or enter the price or cheapest-pint ranking. The ESLint
  fences in `lib/operatorFactsLint.mjs` stay as they are.
- Only a verified operator of that pub can send it. The claim review is still
  the gate on who may speak for a pub.
- The deal leaves by itself when its night is over.

**What we accept.** Free text from a verified pub reaches drinkers before
anyone at PubMaxx reads it. Until now, no free text reached a guest unread.
The limits are the operator check, the rate limit, the 120 and 500 character
caps, the one-day life of the deal, and the take-down.

**Alternatives considered.** Tell the moderator when a deal waits: it still
needs a person awake before the night, and it adds a message channel. Publish
every proposal at once: a price or a correction changes what we say about a
pub for good, so those keep review.
