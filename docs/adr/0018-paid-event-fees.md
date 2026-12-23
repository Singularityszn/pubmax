# ADR 0018. Fees for paid events after launch

## Status

The captain approved the rates. Stripe Connect and paid checkout stay out of the launch.

## Decision

For a paid event, PubMaxxing will charge the organiser a percentage of the ticket price.
The rate depends on how the buyer found the event.

| How the buyer found the event | PubMaxxing fee | Fee on a £20 ticket |
| --- | ---: | ---: |
| The organiser shared a link with their audience | 3% | £0.60 |
| The buyer discovered the event through PubMaxxing | 5% | £1.00 |

The lower rate recognises the audience the organiser brought. The higher rate pays for discovery through PubMaxxing.
Neither rate adds a booking fee to the buyer’s ticket. Free events and ordinary RSVPs stay free.
The examples show only the PubMaxxing fee. Payment processing costs are separate.

## Before checkout goes live

Decide which rate applies when a buyer uses both routes or the source is unknown.
Agree how to handle payment processing costs, refunds and rounding.

The launch limits in [the venue operator decision](0011-venue-operator-rail.md) and
[the entitlement decision](0012-entitlement-ledger-contract.md) still apply.
