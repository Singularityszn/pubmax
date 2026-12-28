import { describe, expect, it } from "vitest";

import {
  bindDeviceAccountOwner,
  DEVICE_ACCOUNT_OWNER_KEY,
  releaseDeviceAccountOwner,
} from "@/lib/deviceAccountIdentity";
import {
  markPlanInviteRsvpDoorTaken,
  planInviteRsvpReturnPath,
  safePlanInviteRsvpReturnTo,
  takePendingPlanInviteRsvp,
} from "@/lib/planInviteRsvpReturn";

const TOKEN = "0123456789abcdef0123456789abcdef";
const OTHER_TOKEN = "fedcba9876543210fedcba9876543210";
const NOW = 1_800_000_000_000;

function storage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
    get length() {
      return values.size;
    },
    key: (index: number) => [...values.keys()][index] ?? null,
  };
}

describe("the crawl invite return address", () => {
  it.each([
    `/invite/${TOKEN}`,
    `/invite/${TOKEN}?rsvp=going`,
    `/invite/${TOKEN}?rsvp=maybe`,
    `/invite/${TOKEN}?rsvp=declined`,
  ])("keeps the invite and the tapped reply: %s", (door) => {
    expect(safePlanInviteRsvpReturnTo(door)).toBe(door);
  });

  it.each([
    `/invite/${TOKEN}?rsvp=unknown`,
    `/invite/${TOKEN}?rsvp=going&rsvp=maybe`,
    `/invite/${TOKEN}?rsvp=going&next=https://evil.test`,
    `/invite/${TOKEN}?next=/login`,
    `/invite/${TOKEN}?rsvp=going#share`,
    `/invite/${TOKEN}#share`,
    `/invite/${TOKEN}/extra`,
    `/invite/${TOKEN.toUpperCase()}`,
    `/invite/${TOKEN.slice(1)}`,
    `/invite/${"a".repeat(64)}`,
    "/invite/",
    `//evil.test/invite/${TOKEN}`,
    `https://evil.test/invite/${TOKEN}`,
    `/invite/../login?rsvp=going`,
    `/invite\\${TOKEN}`,
    `/plan/${TOKEN}?rsvp=going`,
    "",
    null,
  ])("refuses anything else: %s", (door) => {
    expect(safePlanInviteRsvpReturnTo(door)).toBeNull();
  });

  it("builds the door only for a classic invite token", () => {
    expect(planInviteRsvpReturnPath(TOKEN, "going")).toBe(`/invite/${TOKEN}?rsvp=going`);
    expect(planInviteRsvpReturnPath(TOKEN, null)).toBe(`/invite/${TOKEN}`);
    expect(planInviteRsvpReturnPath("not-a-token", "going")).toBeNull();
  });
});

describe("finishing the tapped reply after sign-in", () => {
  it("records nothing for a link that carries ?rsvp= without this device's tap", () => {
    expect(takePendingPlanInviteRsvp("?rsvp=going", TOKEN, storage(), NOW)).toBeNull();
  });

  it.each(["going", "maybe", "declined"] as const)("sends the tapped %s reply once", (status) => {
    const device = storage();
    markPlanInviteRsvpDoorTaken(device, TOKEN, status, NOW);
    expect(takePendingPlanInviteRsvp(`?rsvp=${status}`, TOKEN, device, NOW + 60_000)).toBe(status);
    expect(takePendingPlanInviteRsvp(`?rsvp=${status}`, TOKEN, device, NOW + 61_000)).toBeNull();
  });

  it.each([["going", "maybe"], ["maybe", "going"]] as const)("replays only the latest tapped reply", (first, latest) => {
    const device = storage();
    markPlanInviteRsvpDoorTaken(device, TOKEN, first, NOW);
    markPlanInviteRsvpDoorTaken(device, TOKEN, latest, NOW);
    expect(takePendingPlanInviteRsvp(`?rsvp=${first}`, TOKEN, device, NOW)).toBeNull();
    expect(takePendingPlanInviteRsvp(`?rsvp=${latest}`, TOKEN, device, NOW)).toBe(latest);
  });

  it("never lets a tap on one invite answer another", () => {
    const device = storage();
    markPlanInviteRsvpDoorTaken(device, OTHER_TOKEN, "going", NOW);
    expect(takePendingPlanInviteRsvp("?rsvp=going", TOKEN, device, NOW)).toBeNull();
  });

  it("forgets a tap after half an hour", () => {
    const device = storage();
    markPlanInviteRsvpDoorTaken(device, TOKEN, "going", NOW);
    expect(takePendingPlanInviteRsvp("?rsvp=going", TOKEN, device, NOW + 30 * 60_000)).toBeNull();
  });

  it("keeps the tap when the address carries no reply", () => {
    const device = storage();
    markPlanInviteRsvpDoorTaken(device, TOKEN, "going", NOW);
    expect(takePendingPlanInviteRsvp("", TOKEN, device, NOW)).toBeNull();
    expect(takePendingPlanInviteRsvp("?rsvp=declined", TOKEN, device, NOW)).toBeNull();
    expect(takePendingPlanInviteRsvp("?rsvp=going", TOKEN, device, NOW)).toBe("going");
  });

  it("survives the first sign-in and goes with a sign-out", () => {
    const local = storage();
    markPlanInviteRsvpDoorTaken(local, TOKEN, "going", NOW);
    expect(bindDeviceAccountOwner("user-a", local, storage())).toBe(true);
    expect(local.getItem(DEVICE_ACCOUNT_OWNER_KEY)).toBe("user-a");

    markPlanInviteRsvpDoorTaken(local, OTHER_TOKEN, "going", NOW);
    releaseDeviceAccountOwner(local, storage());
    expect(takePendingPlanInviteRsvp("?rsvp=going", TOKEN, local, NOW)).toBeNull();
    expect(takePendingPlanInviteRsvp("?rsvp=going", OTHER_TOKEN, local, NOW)).toBeNull();
  });

  it("survives the first sign-in with the reply still to send", () => {
    const local = storage();
    markPlanInviteRsvpDoorTaken(local, TOKEN, "going", NOW);
    bindDeviceAccountOwner("user-a", local, storage());
    expect(takePendingPlanInviteRsvp("?rsvp=going", TOKEN, local, NOW)).toBe("going");
  });

  it("clears all pending replies on an account switch but keeps them on a refresh", () => {
    const local = storage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-a", unrelated: "keep" });
    markPlanInviteRsvpDoorTaken(local, TOKEN, "going", NOW);
    markPlanInviteRsvpDoorTaken(local, OTHER_TOKEN, "maybe", NOW);
    expect(bindDeviceAccountOwner("user-a", local, storage())).toBe(false);
    expect(takePendingPlanInviteRsvp("?rsvp=going", TOKEN, local, NOW)).toBe("going");
    markPlanInviteRsvpDoorTaken(local, TOKEN, "going", NOW);
    expect(bindDeviceAccountOwner("user-b", local, storage())).toBe(true);
    expect(takePendingPlanInviteRsvp("?rsvp=going", TOKEN, local, NOW)).toBeNull();
    expect(takePendingPlanInviteRsvp("?rsvp=maybe", OTHER_TOKEN, local, NOW)).toBeNull();
    expect(local.getItem("unrelated")).toBe("keep");
  });
});

it("does not replay a reply for a different meeting time after sign-in", () => {
  const device = storage();
  markPlanInviteRsvpDoorTaken(device, TOKEN, "going", NOW, "2027-04-01T19:00:00+01:00");
  expect(takePendingPlanInviteRsvp("?rsvp=going", TOKEN, device, NOW, "2027-04-01T21:00:00+01:00")).toBeNull();
  expect(takePendingPlanInviteRsvp("?rsvp=going", TOKEN, device, NOW, "2027-04-01T18:00:00Z")).toBe("going");
});
