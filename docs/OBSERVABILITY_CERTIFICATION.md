# Observability verification

ADR 0007 owns provider boundaries. ADR 0009 owns visitor analytics. Code and local request proof do not establish a production deployment.

## Code contract

- Product events use the closed registry and are checked again at `/api/events`.
- Visitor statistics start by default. An earlier No thanks, the site off switch and Do Not Track stop browser, named-event and Vercel transports.
- Browser SDK events use daily cookieless identity, with no person profile, stored visitor ID, identify, alias, replay, autocapture or heatmaps.
- The proxy forwards the trusted visitor address. Named events carry the same original address, user agent and site host with a fresh timestamp.
- Browser measurements exclude private account, message, admin and recovery surfaces. Coarse paths remove dynamic values and query strings.
- Browser exceptions contain bounded error types, coarse surfaces and first-party stack frames, without messages.
- The site switch clears pending visitor events. Earlier analytics cookies and stored identifiers are removed.
- Supabase remains authoritative for PNC. Visitor telemetry cannot increment PNC or provide account DAU/WAU.

## Provider facts

The captain's read-only check on 12 December 2026 found PostHog cookieless tracking and IP anonymisation enabled. The organisation uses a paid plan with an event retention limit of up to 7 years. The period currently configured is unconfirmed. No code change shortens provider retention.

Before deploy, the captain must set and confirm 1 year under Settings > Project > Product analytics > Events retention. The draft privacy sentence describes that intended setting, with deletion potentially later. No provider setting, migration or deployment is authorised by this document.

## Deployment proof still needed

1. Deploy only on the captain's instruction, with the matching privacy notice.
2. Record the exact release and provider project.
3. Check grouped same-day funnels using registry names and production attribution.
4. Check the privacy off switch and Do Not Track across all visitor transports.
5. Keep account identity, free text, handles, messages, voice content and coordinates out of analytics.
6. Record provider retention and dashboard evidence without treating local interceptions as production delivery.

Replay remains disabled. Native shells and signed-in flows require their own runtime evidence.
