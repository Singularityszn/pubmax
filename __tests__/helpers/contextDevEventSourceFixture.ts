import type { HarvestSource } from "@/lib/harvest/sourcePolicy";

// An offline first-party venue-events page that drives the Context.dev lane tests.
const PUBCO_EVENTS_SOURCE: HarvestSource = {
  id: "example-pubco-events",
  label: "Example Pub Co",
  url: "https://www.example-pubco.co.uk/event-finder",
  kind: "venue-events",
  firstParty: true,
  access: { allowed: true, evidence: "Test fixture.", checkedOn: "2026-11-12" },
  notes: "Test fixture for the Context.dev events lane.",
};

// A first-party venue-events page the policy refuses, so the lane must never ask for it.
export const REFUSED_PUBCO_EVENTS_SOURCE: HarvestSource = {
  id: "example-refused-pubco-events",
  label: "Example Refused Pub Co",
  url: "https://www.example-refused-pubco.co.uk/event-finder",
  kind: "venue-events",
  firstParty: true,
  access: { allowed: false, reason: "robots-disallowed", evidence: "Test fixture.", checkedOn: "2026-11-12" },
  notes: "Test fixture for a refused Context.dev events page.",
};

// The register's own first-party events pages are live sites, so the lane tests replace them.
export function withPubcoEventSources(sources: readonly HarvestSource[]): HarvestSource[] {
  return [...sources.filter((source) => !(source.kind === "venue-events" && source.firstParty)), PUBCO_EVENTS_SOURCE];
}
