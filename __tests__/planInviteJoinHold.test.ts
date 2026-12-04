import { expect, it } from "vitest";

import { heldPlanInviteJoin, holdPlanInviteJoin } from "@/lib/planInviteJoinHold";

const PLAN_ID = "11111111-1111-4111-8111-111111111111";

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value); },
    removeItem: (key: string) => { items.delete(key); },
  };
}

it("holds a classic invite token after trim and lowercase", () => {
  const storage = memoryStorage();
  const classic = "a".repeat(32);
  const held = holdPlanInviteJoin(storage, PLAN_ID, `  ${classic.toUpperCase()}  `, null, 1_000);
  expect(held).toBe(true);
  expect(heldPlanInviteJoin(storage, PLAN_ID, null, 1_000)).toBe(classic);
});

it("holds a trimmed one-use invite token", () => {
  const storage = memoryStorage();
  const oneUse = "b".repeat(64);
  expect(holdPlanInviteJoin(storage, PLAN_ID, `  ${oneUse}  `, "account-a", 1_000)).toBe(true);
  expect(heldPlanInviteJoin(storage, PLAN_ID, "account-a", 1_000)).toBe(oneUse);
});

it("rejects a token that is not a classic or one-use invite", () => {
  expect(holdPlanInviteJoin(memoryStorage(), PLAN_ID, "not-an-invite", null, 1_000)).toBe(false);
});
