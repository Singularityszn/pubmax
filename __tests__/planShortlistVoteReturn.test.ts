import { describe, expect, it } from "vitest";

import { bindDeviceAccountOwner, DEVICE_ACCOUNT_OWNER_KEY, releaseDeviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { planHandleClaimHref } from "@/lib/planAccountGate";
import { bindPlanShortlistVoteDoor, hasPendingPlanShortlistVoteClaimReturn, markPlanShortlistVoteDoorTaken, pendingPlanShortlistVote, planShortlistVoteReturnPath, safePlanShortlistVoteReturnTo, withoutPlanShortlistVote } from "@/lib/planShortlistVoteReturn";
import { PLAN_SHORTLIST_VOTE_DOOR_PREFIX } from "@/lib/planStorageKeys";

const TOKEN = "0123456789abcdef0123456789abcdef";
const OTHER_TOKEN = "fedcba9876543210fedcba9876543210";
const PLAN_ID = "plan-123";
const NOW = 1_800_000_000_000;

function storage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    get length() { return values.size; },
    key: (index: number) => [...values.keys()][index] ?? null,
  };
}

describe("the shortlist vote return address", () => {
  it("keeps one selected pub on the same invite", () => {
    const path = `/invite/${TOKEN}?vote=pub-a`;
    expect(planShortlistVoteReturnPath(TOKEN, "pub-a")).toBe(path);
    expect(safePlanShortlistVoteReturnTo(path)).toBe(path);
  });

  it.each([
    `/invite/${TOKEN}`,
    `/invite/${TOKEN}?vote=pub-a&vote=pub-b`,
    `/invite/${TOKEN}?vote=pub-a&next=/login`,
    `/invite/${TOKEN}?vote=pub-a#share`,
    `/invite/${TOKEN.toUpperCase()}?vote=pub-a`,
    `/invite/${TOKEN}?vote=bad%2Fid`,
    `/invite/${TOKEN}?vote=pub-a%26next%3D%2Flogin`,
    `/invite/${TOKEN}/extra?vote=pub-a`,
    `//evil.test/invite/${TOKEN}?vote=pub-a`,
    `/invite/../login?vote=pub-a`,
  ])("refuses an unsafe shortlist return: %s", (path) => {
    expect(safePlanShortlistVoteReturnTo(path)).toBeNull();
  });

  it("strips only the selected-pub query from a handled address", () => {
    expect(withoutPlanShortlistVote("?vote=pub-a&campaign=invite")).toBe("?campaign=invite");
  });
});

describe("restoring a shortlist choice after sign-in", () => {
  it("requires the matching device marker, invite, plan and account", () => {
    const device = storage();
    expect(markPlanShortlistVoteDoorTaken(device, TOKEN, PLAN_ID, "pub-a", null, NOW)).toBe(true);

    expect(pendingPlanShortlistVote("?vote=pub-a", TOKEN, PLAN_ID, "account-a", device, NOW + 1)).toBe("pub-a");
    expect(device.getItem(`${PLAN_SHORTLIST_VOTE_DOOR_PREFIX}${TOKEN}`)).toContain('"accountId":null');
    expect(bindPlanShortlistVoteDoor(device, TOKEN, PLAN_ID, "pub-a", "account-a", NOW + 1)?.accountId).toBe("account-a");
    expect(pendingPlanShortlistVote("?vote=pub-a", TOKEN, PLAN_ID, "account-b", device, NOW + 2)).toBeNull();
    expect(pendingPlanShortlistVote("?vote=pub-a", TOKEN, "replaced-plan", "account-a", device, NOW + 3)).toBeNull();
  });

  it("does not treat a visited or replayed link as a choice", () => {
    const device = storage();
    markPlanShortlistVoteDoorTaken(device, TOKEN, PLAN_ID, "pub-a", "account-a", NOW);
    expect(pendingPlanShortlistVote("", TOKEN, PLAN_ID, "account-a", device, NOW)).toBeNull();
    expect(pendingPlanShortlistVote("?vote=pub-b", TOKEN, PLAN_ID, "account-a", device, NOW)).toBeNull();
    expect(pendingPlanShortlistVote("?vote=pub-a", OTHER_TOKEN, PLAN_ID, "account-a", device, NOW)).toBeNull();
    expect(device.getItem(`${PLAN_SHORTLIST_VOTE_DOOR_PREFIX}${TOKEN}`)).not.toBeNull();
  });

  it("checks an account-bound return without changing the stored state", () => {
    const device = storage();
    markPlanShortlistVoteDoorTaken(device, TOKEN, PLAN_ID, "pub-a", null, NOW);
    const before = device.getItem(`${PLAN_SHORTLIST_VOTE_DOOR_PREFIX}${TOKEN}`);

    expect(pendingPlanShortlistVote("?vote=pub-a", TOKEN, PLAN_ID, "account-a", device, NOW + 1)).toBe("pub-a");
    expect(device.getItem(`${PLAN_SHORTLIST_VOTE_DOOR_PREFIX}${TOKEN}`)).toBe(before);
  });

  it("expires after thirty minutes and refuses a future timestamp", () => {
    const device = storage();
    markPlanShortlistVoteDoorTaken(device, TOKEN, PLAN_ID, "pub-a", "account-a", NOW);
    expect(pendingPlanShortlistVote("?vote=pub-a", TOKEN, PLAN_ID, "account-a", device, NOW + 30 * 60_000)).toBeNull();

    markPlanShortlistVoteDoorTaken(device, TOKEN, PLAN_ID, "pub-a", "account-a", NOW + 10_000);
    expect(pendingPlanShortlistVote("?vote=pub-a", TOKEN, PLAN_ID, "account-a", device, NOW)).toBeNull();
  });

  it("fails closed when storage cannot keep the choice", () => {
    const blocked = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
      removeItem: () => { throw new Error("blocked"); },
    };
    expect(markPlanShortlistVoteDoorTaken(blocked, TOKEN, PLAN_ID, "pub-a", null, NOW)).toBe(false);
    expect(pendingPlanShortlistVote("?vote=pub-a", TOKEN, PLAN_ID, "account-a", blocked, NOW)).toBeNull();
  });

  it("keeps the choice through the first sign-in and clears it on sign-out", () => {
    const local = storage();
    markPlanShortlistVoteDoorTaken(local, TOKEN, PLAN_ID, "pub-a", null, NOW);
    expect(bindPlanShortlistVoteDoor(local, TOKEN, PLAN_ID, "pub-a", "account-a", NOW + 1)?.accountId).toBe("account-a");
    expect(bindDeviceAccountOwner("account-a", local, storage())).toBe(true);
    expect(local.getItem(DEVICE_ACCOUNT_OWNER_KEY)).toBe("account-a");
    expect(pendingPlanShortlistVote("?vote=pub-a", TOKEN, PLAN_ID, "account-a", local, NOW + 1)).toBe("pub-a");

    markPlanShortlistVoteDoorTaken(local, OTHER_TOKEN, PLAN_ID, "pub-b", null, NOW);
    releaseDeviceAccountOwner(local, storage());
    expect(pendingPlanShortlistVote("?vote=pub-a", TOKEN, PLAN_ID, "account-a", local, NOW + 2)).toBeNull();
    expect(pendingPlanShortlistVote("?vote=pub-b", OTHER_TOKEN, PLAN_ID, "account-a", local, NOW + 2)).toBeNull();
  });

  it("defers optional account steps only for this account's pending invite choice", () => {
    const device = storage();
    markPlanShortlistVoteDoorTaken(device, TOKEN, PLAN_ID, "pub-a", null, NOW);
    bindPlanShortlistVoteDoor(device, TOKEN, PLAN_ID, "pub-a", "account-a", NOW + 1);
    const before = device.getItem(`${PLAN_SHORTLIST_VOTE_DOOR_PREFIX}${TOKEN}`);
    const claim = `https://pubmaxxing.com${planHandleClaimHref(`/invite/${TOKEN}?vote=pub-a`)}`;
    expect(hasPendingPlanShortlistVoteClaimReturn(claim, device, "account-a", NOW + 1)).toBe(true);
    expect(hasPendingPlanShortlistVoteClaimReturn(claim, device, "account-b", NOW + 2)).toBe(false);
    expect(device.getItem(`${PLAN_SHORTLIST_VOTE_DOOR_PREFIX}${TOKEN}`)).toBe(before);
    expect(hasPendingPlanShortlistVoteClaimReturn(claim, storage(), "account-a", NOW + 2)).toBe(false);
  });
});
