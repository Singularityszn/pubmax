// @vitest-environment jsdom

import { expect, it, vi } from "vitest";

import { bindDeviceAccountOwner, DEVICE_ACCOUNT_OWNER_KEY, setAsideDeviceOwnerPlan } from "@/lib/deviceAccountIdentity";
import { composerAcceptanceStorage, readComposerAcceptanceRecords } from "@/lib/planComposerHandoff";
import { chooseOwnerPlan, PLAN_OWNER_HOLD_KEY, ownerPlansToChoose, readPlanOwnerHold, tabHoldsDevicePlan } from "@/lib/planOwnerHold";

const ROUTE = "pubmax:plan-route-draft:v2";
const DRAFT = "pubmax:plan-draft:v2";
const bind = () => bindDeviceAccountOwner("user-a", localStorage, sessionStorage);

it("never writes over the Plan that came back, from a tab that still holds the one another tab saved", () => {
  localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "user-a");
  localStorage.setItem(ROUTE, "Soho route");
  setAsideDeviceOwnerPlan(localStorage, sessionStorage);
  localStorage.setItem(ROUTE, "Camden route");
  sessionStorage.setItem(DRAFT, "Camden request");
  bind();
  expect(chooseOwnerPlan(localStorage, sessionStorage, "user-a", "front")).toBe(true);
  const otherTab = { ...sessionStorage };
  // Two tabs bind in the same moment, and an unchanged write by one would hide the move by the other.
  const writes = vi.spyOn(Storage.prototype, "setItem");
  bind();
  expect(writes.mock.calls.map(([key]) => key)).not.toContain(PLAN_OWNER_HOLD_KEY);
  writes.mockRestore();

  // This tab saves Camden, so the older Soho Plan returns to the device.
  localStorage.removeItem(ROUTE);
  sessionStorage.removeItem(DRAFT);
  bind();
  expect(localStorage.getItem(ROUTE)).toBe("Soho route");

  sessionStorage.clear();
  for (const [key, value] of Object.entries(otherTab)) sessionStorage.setItem(key, value);
  const route = composerAcceptanceStorage(localStorage, { ...readComposerAcceptanceRecords(), identity: null }, "local")!;
  expect(() => route.setItem(ROUTE, "Camden route")).toThrow();
  expect(() => route.removeItem(ROUTE)).toThrow();
  expect(localStorage.getItem(ROUTE)).toBe("Soho route");

  // Once its account answers, the other tab follows the device, and its own request waits.
  bind();
  expect(sessionStorage.getItem(DRAFT)).toBeNull();
  expect(ownerPlansToChoose(localStorage, sessionStorage, "user-a")?.waiting).toMatchObject({ [DRAFT]: "Camden request" });
});

it("closes the question in a tab where another tab answered it first, with the plan of that answer in front", () => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "user-a");
  localStorage.setItem(ROUTE, "Soho route");
  setAsideDeviceOwnerPlan(localStorage, sessionStorage);
  localStorage.setItem(ROUTE, "Camden route");
  sessionStorage.setItem(DRAFT, "Camden request");
  bind();
  const thisTab = { ...sessionStorage };
  expect(chooseOwnerPlan(localStorage, sessionStorage, "user-a", "waiting")).toBe(true);

  sessionStorage.clear();
  for (const [key, value] of Object.entries(thisTab)) sessionStorage.setItem(key, value);
  const before = readPlanOwnerHold();
  expect(chooseOwnerPlan(localStorage, sessionStorage, "user-a", "front")).toBe(true);
  // The page reads the storage again only on a new revision, and this tab's half then follows the device.
  expect(readPlanOwnerHold().revision).toBe(before.revision + 1);
  expect(ownerPlansToChoose(localStorage, sessionStorage, "user-a")).toBeNull();
  expect([localStorage.getItem(ROUTE), sessionStorage.getItem(DRAFT), tabHoldsDevicePlan(localStorage, sessionStorage)]).toEqual(["Soho route", null, true]);
  expect(Object.values(sessionStorage)).toContain("Camden request");

  // The same answer in both tabs changes no plan, and the question still goes.
  const same = readPlanOwnerHold();
  chooseOwnerPlan(localStorage, sessionStorage, "user-a", "front");
  expect(readPlanOwnerHold()).not.toBe(same);

  // A damaged record holds no save back.
  localStorage.setItem(PLAN_OWNER_HOLD_KEY, JSON.stringify({ owner: "user-a" }));
  expect(tabHoldsDevicePlan(localStorage, sessionStorage)).toBe(true);
});
