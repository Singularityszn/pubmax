// What the Crews surface is allowed to say and send.

import { describe, expect, it } from "vitest";

import {
  crewIdempotencyKey,
  crewInvitePath,
  crewInviteUrl,
  startCrewPlanBody,
} from "@/lib/socialCrewsUi";

const CREW_ID = "50000000-0000-4000-8000-000000000001";
const INVITATION_ID = "70000000-0000-4000-8000-000000000001";

describe("crew write keys", () => {

  it("gives two attempts two keys, so a real retry replays and a new one does not", () => {
    let index = 0;
    const next = () => `aaaaaaaa-bbbb-4ccc-8ddd-00000000000${index++}`;
    expect(crewIdempotencyKey("crew-invite", next)).not.toBe(
      crewIdempotencyKey("crew-invite", next),
    );
  });
});

describe("start a crew", () => {
  it("shapes exactly the plan create the route accepts", () => {
    const body = startCrewPlanBody({
      name: "  Friday in Soho  ",
      startTime: "2026-08-07T19:00",
      hostName: "alice",
      venue: { id: "venue-a", name: "The First" },
    });
    expect(body).toMatchObject({
      title: "Friday in Soho",
      creatorName: "alice",
      stops: [{ venueId: "venue-a", venueName: "The First" }],
    });
    expect(typeof body?.startTime).toBe("string");
  });
});

describe("crew invite link", () => {
  it("carries the crew and the invitation, and encodes both", () => {
    expect(crewInvitePath(CREW_ID, INVITATION_ID)).toBe(
      `/social/crews/${CREW_ID}?invitation=${INVITATION_ID}`,
    );
    expect(crewInviteUrl(CREW_ID, INVITATION_ID, "https://pubmaxx.com/")).toBe(
      `https://pubmaxx.com/social/crews/${CREW_ID}?invitation=${INVITATION_ID}`,
    );
  });
});
