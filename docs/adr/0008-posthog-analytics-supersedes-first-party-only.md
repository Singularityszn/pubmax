# ADR 0008: PostHog analytics supersedes the first-party-only decision

## Status

Superseded by ADR 0009. This record preserves the former decision for context;
ADR 0009 owns the current analytics contract.

## Context

In July 2026 an owner-locked decision held that analytics would use only a
self-owned first-party beacon, with no third-party analytics store. That
decision was recorded in a planning document that was never committed to this
repository, so it cannot be located here and no path is cited for it. The
description above is the whole of what this record can show of it.

The shipped system instead uses first-party collection boundaries and PostHog EU
as its analytics store. On 27 July 2026, the captain confirmed that this
architecture is intentional: "We need analytics because thats how we can measure
success." This is a product decision, not an accidental implementation
divergence.

## Decision

The first-party collection boundaries and PostHog EU remain. ADR 0009 now
owns the daily cookieless identity, default collection, off switch, DNT,
property filters and privacy notice. The former consent and persistent
identity descriptions are superseded. Do not restore them from this record.

## Consequences

- PostHog EU remains the product-interaction analytics authority established by
  ADR 0007.
- First-party routes remain privacy and validation boundaries, not a separate
  analytics warehouse.
- Any future sink, identity linkage, automatic capture, session recording, or
  expansion beyond the closed product-event and pageview vocabularies requires
  a new decision and matching privacy review.
