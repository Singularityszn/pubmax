// @vitest-environment jsdom

import { expect, it, vi } from "vitest";

import { bindDeviceAccountOwner, DEVICE_ACCOUNT_OWNER_KEY, setAsideDeviceOwnerPlan } from "@/lib/deviceAccountIdentity";
import { composerAcceptanceStorage, readComposerAcceptanceRecords } from "@/lib/planComposerHandoff";
import { chooseOwnerPlan, PLAN_OWNER_HOLD_KEY, ownerPlansToChoose } from "@/lib/planOwnerHold";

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
