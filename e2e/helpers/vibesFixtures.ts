import type { Page } from "@playwright/test";
import { mockReadyEmptyOut, mockTonightSpine } from "./tonightFixtures";
import type { VibesNight } from "../../lib/vibes";

const VIBES_NOW = "2026-12-10T14:00:00Z";
const VIBES_NIGHTS: VibesNight[] = [
  { id: "00000000-0000-4000-8000-000000000101", title: "Thursday Soho Pint Crawl", startsAt: "2026-12-10T19:00:00Z", status: "hosting", host: "karan", venueId: "venue-1bz7oic", venueName: "The Harp, Covent Garden", coverUrl: null, inviteToken: "sample-soho-invite", mates: ["mia", "dev", "sam"] },
  { id: "00000000-0000-4000-8000-000000000102", title: "Borough Market Sunday", startsAt: "2026-12-13T14:00:00Z", status: "invited", host: "dev", venueId: "venue-16ze6b1", venueName: "The George Inn, Borough", coverUrl: null, inviteToken: "sample-borough-invite", mates: [] },
  { id: "00000000-0000-4000-8000-000000000103", title: "Monday Quiz Night", startsAt: "2026-12-14T19:30:00Z", status: "going", host: "jo", venueId: "venue-alrti6", venueName: "Ye Olde Cheshire Cheese, Fleet Street", coverUrl: null, inviteToken: "sample-quiz-invite", mates: ["jo", "sam"] },
];

export async function installVibesFixtures(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date(VIBES_NOW));
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  await mockReadyEmptyOut(page);
  await page.route("**/data/venues_slim.json", (route) => route.fulfill({ json: { rows: [
    { id: "venue-1otcj9u", lat: 51.4475, lng: -0.126802 },
    { id: "venue-1lqxwbp", lat: 51.514, lng: -0.129825 },
    { id: "venue-1snxfi3", lat: 51.56971, lng: -0.17416 },
    { id: "venue-eltcmh", lat: 51.5121, lng: -0.103677 },
    { id: "venue-alrti6", lat: 51.51442896, lng: -0.107211023 },
  ] } }));
  await mockTonightSpine(page, [
    { id: "vibes-folk", venueId: "venue-eltcmh", placeName: "The Blackfriar", title: "Live folk in the back bar", kind: "music", startsAt: "2026-12-10T20:30:00Z", endsAt: "2026-12-10T23:00:00Z", source: { label: "The Blackfriar", url: "https://example.test/folk" }, observedAt: "2026-12-10T12:00:00Z", confidence: "listed" },
    { id: "vibes-quiz", venueId: "venue-alrti6", placeName: "Ye Olde Cheshire Cheese", title: "Thursday pub quiz", kind: "quiz", startsAt: "2026-12-10T19:30:00Z", endsAt: "2026-12-10T22:00:00Z", source: { label: "The pub", url: "https://example.test/quiz" }, observedAt: "2026-12-10T12:00:00Z", confidence: "listed" },
  ], VIBES_NOW);
  await page.route("**/api/vibes/nights?**", (route) => route.fulfill({ json: { nights: new URL(route.request().url()).searchParams.get("period") === "past" ? [] : VIBES_NIGHTS } }));
  await page.route("**/api/social/crews?**", (route) => route.fulfill({ json: { items: [], nextCursor: null } }));
  await page.route("**/api/notifications?**", (route) => route.fulfill({ json: { notifications: [], unread: 0, crewInvitations: [] } }));
  await page.route("**/api/social/mates-board", (route) => route.fulfill({ json: { status: "ready", capped: false, rows: ["mia", "dev", "sam", "jo"].map((handle) => ({ handle, self: false, total: 1, level: 1 })) } }));
  await page.route("**/api/open-crawls", (route) => route.fulfill({ json: { status: "ready", crawls: [
    { crewId: "00000000-0000-4000-8000-000000000203", title: "Clapham Common loop", startTime: "2026-12-10T19:00:00Z", hostHandle: "jo", memberCount: 2, capacity: 8, meetingVenueId: "venue-1otcj9u", meetingVenueName: "The Hand in Hand", description: "A few pubs in Clapham" },
    { crewId: "00000000-0000-4000-8000-000000000201", title: "Soho after work", startTime: "2026-12-10T18:30:00Z", hostHandle: "mia", memberCount: 3, capacity: 8, meetingVenueId: "venue-1lqxwbp", meetingVenueName: "The Montagu Pyke", description: "A few pubs after work" },
    { crewId: "00000000-0000-4000-8000-000000000202", title: "Hampstead Heath Fireside Walk", startTime: "2026-12-11T14:00:00Z", hostHandle: "sam", memberCount: 2, capacity: 8, meetingVenueId: "venue-1snxfi3", meetingVenueName: "The Spaniards Inn", description: "A walk and a pub" },
  ] } }));
}
