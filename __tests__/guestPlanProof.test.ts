import { describe, expect, it } from "vitest";

import {
  bindDeviceAccountOwner,
  DEVICE_ACCOUNT_OWNER_KEY,
  dropPlanOfDepartedGuest,
  markGuestTab,
  readStrangerArrivals,
  releaseDeviceAccountOwner,
  setAsideDeviceOwnerPlan,
} from "@/lib/deviceAccountIdentity";
import { noteLinkSignIn, noteTabAttempt, noteTabSignIn } from "@/lib/guestPlanProof";
import { keepGuestPlanForSignIn, showTabPlan } from "@/lib/planSignIn";
import { keepPubImportReview, readPubImportReview } from "@/lib/pubImportReview";

function sweepableStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
    get length() { return values.size; },
    key: (index: number) => [...values.keys()][index] ?? null,
  };
}

describe("a guest's Plan in this tab", () => {
  const token = (userId: string) => `h.${btoa(JSON.stringify({ sub: userId }))}.s`;
  const hour = 60 * 60_000;
  function guestTab(asked: boolean) {
    const local = sweepableStorage({ "pubmax:plan-route-draft:v2": "guest route" });
    const session = sweepableStorage({ "pubmax:plan-draft:v2": "guest request" });
    markGuestTab(local, session);
    showTabPlan(local, session, { "pubmax:plan-route-draft:v2": "guest route" });
    if (asked) {
      keepGuestPlanForSignIn(local, session);
      noteTabAttempt(session, "guest-link", Date.now() + hour);
    }
    return { local, session };
  }
  /** Another tab on the device signs `userId` in and binds first, or has not bound yet. */
  function otherTabBinds(local: ReturnType<typeof sweepableStorage>, userId: string, first: boolean) {
    if (first) bindDeviceAccountOwner(userId, local, sweepableStorage());
  }

  it.each([[false, true], [false, false], [true, true], [true, false]])(
    "never reaches an account that signs in from another tab (asked to sign in: %s, that tab binds first: %s)",
    (asked, first) => {
      const { local, session } = guestTab(asked);
      noteLinkSignIn(local, "somebody-elses-link", token("user-b"));
      otherTabBinds(local, "user-b", first);
      expect(bindDeviceAccountOwner("user-b", local, session)).toBe(true);
      expect(session.getItem("pubmax:plan-draft:v2")).toBeNull();
      expect(local.getItem("pubmax:plan-route-draft:v2")).toBeNull();
    },
  );

  it.each([[true, true], [false, false]])("gives the pub list a guest imported only to the account this tab signs in (this tab: %s)", (here, given) => {
    const { local, session } = guestTab(true);
    keepPubImportReview(session, { importId: "list", source: null, items: [], truncated: false });
    if (here) noteTabSignIn(session, token("user-b"));
    bindDeviceAccountOwner("user-b", local, session);
    expect(readPubImportReview(session, "user-b") !== null).toBe(given);
  });

  it("clears a stranger's Plan, and leaves their other unfinished work as it was", () => {
    const { local, session } = guestTab(false);
    const others = { "pubmax_pint_drop_draft:pub-1": "6.40", "pubmax:referral-follow-handle": "sam" };
    for (const [key, value] of Object.entries(others)) session.setItem(key, value);
    otherTabBinds(local, "user-b", true);
    bindDeviceAccountOwner("user-b", local, session);
    expect(session.getItem("pubmax:plan-draft:v2")).toBeNull();
    for (const [key, value] of Object.entries(others)) expect(session.getItem(key)).toBe(value);
  });

  it("stays with the guest who signs in on this tab, whatever another guest saved on the device since", () => {
    const { local, session } = guestTab(true);
    local.setItem("pubmax:plan-route-draft:v2", "somebody else's route");
    noteTabSignIn(session, token("user-a"));
    bindDeviceAccountOwner("user-a", local, session);
    expect(session.getItem("pubmax:plan-draft:v2")).toBe("guest request");
    expect(local.getItem("pubmax:plan-route-draft:v2")).toBe("guest route");
  });

  it.each([true, false])("stays with the guest whose own emailed link opens in another tab (that tab binds first: %s)", (first) => {
    const { local, session } = guestTab(true);
    noteLinkSignIn(local, "guest-link", token("user-a"));
    otherTabBinds(local, "user-a", first);
    bindDeviceAccountOwner("user-a", local, session);
    expect(session.getItem("pubmax:plan-draft:v2")).toBe("guest request");
  });

  it("does not count a link that this tab asked for more than an hour ago", () => {
    const { local, session } = guestTab(true);
    noteTabAttempt(session, "guest-link", Date.now() - 1);
    noteLinkSignIn(local, "guest-link", token("user-a"));
    bindDeviceAccountOwner("user-a", local, session);
    expect(session.getItem("pubmax:plan-draft:v2")).toBeNull();
  });

  it.each([["this tab's own save", "2026-12-21T13:00:00.000Z", true], ["another guest's save", "2026-12-21T13:05:00.000Z", false]])(
    "after a reload on another page, takes only the save that this tab's draft names (the device has %s)", (_, savedAt, kept) => {
      const reference = { savedAt: "2026-12-21T13:00:00.000Z", operationKey: "create-1" };
      const route = JSON.stringify({ savedAt, createOperationKey: "create-1" });
      const answers = JSON.stringify({ savedAt, routeReference: reference });
      const local = sweepableStorage({ "pubmaxx:plan-route-draft:v1": route, "pubmax:plan-intake:v1": answers });
      const session = sweepableStorage({ "pubmax:plan-draft:v2": JSON.stringify({ draft: { routeReference: reference } }) });
      keepGuestPlanForSignIn(local, session);
      noteTabSignIn(session, token("user-a"));
      bindDeviceAccountOwner("user-a", local, session);
      expect([local.getItem("pubmaxx:plan-route-draft:v1"), local.getItem("pubmax:plan-intake:v1")]).toEqual(kept ? [route, answers] : [null, null]);
    },
  );

  it("is not in a copied tab that never showed it, even when that tab signs in", () => {
    const { local, session } = guestTab(false);
    const copied = sweepableStorage({ "pubmax:tab-sign-in:v1": session.getItem("pubmax:tab-sign-in:v1")! });
    keepGuestPlanForSignIn(local, copied);
    noteTabSignIn(copied, token("user-b"));
    bindDeviceAccountOwner("user-b", local, copied);
    expect(local.getItem("pubmax:plan-route-draft:v2")).toBeNull();
  });

  it("refuses to leave for sign-in when the tab cannot store it, and changes nothing", () => {
    const { local, session } = guestTab(false);
    const full = { ...session, setItem: () => { throw new DOMException("full", "QuotaExceededError"); } };
    showTabPlan(local, full, { "pubmax:plan-route-draft:v2": "guest route" });
    expect(keepGuestPlanForSignIn(local, full)).toBe(false);
    expect([local.getItem("pubmax:plan-route-draft:v2"), session.getItem("pubmax:plan-draft:v2")]).toEqual(["guest route", "guest request"]);
  });

  it("gives nothing from a tab that was closed while an account came and went, and keeps what is planned there next", () => {
    const { local, session } = guestTab(true);
    const other = sweepableStorage();
    bindDeviceAccountOwner("user-b", local, other);
    releaseDeviceAccountOwner(local, other);
    dropPlanOfDepartedGuest(local, session, false);
    expect(session.getItem("pubmax:plan-draft:v2")).toBeNull();
    session.setItem("pubmax:plan-draft:v2", "next request");
    dropPlanOfDepartedGuest(local, session, false);
    expect(session.getItem("pubmax:plan-draft:v2")).toBe("next request");
  });

  it("goes as soon as another tab stamps the device, before this tab hears of the session", () => {
    const { local, session } = guestTab(false);
    otherTabBinds(local, "user-b", true);
    dropPlanOfDepartedGuest(local, session, true);
    expect(session.getItem("pubmax:plan-draft:v2")).toBeNull();
  });

  it("never reaches B when a visitor made it in a tab that the signed-out owner used before", () => {
    const local = sweepableStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-a" });
    const session = sweepableStorage({ "pubmax:tab-account-owner:v1": "user-a" });
    markGuestTab(local, session);
    setAsideDeviceOwnerPlan(local, session);
    session.setItem("pubmax:plan-draft:v2", "visitor request");
    const before = readStrangerArrivals();
    otherTabBinds(local, "user-b", true);
    bindDeviceAccountOwner("user-b", local, session);
    expect(session.getItem("pubmax:plan-draft:v2")).toBeNull();
    // The open form resets on this count, so B never sees the visitor's stops.
    expect(readStrangerArrivals()).toBe(before + 1);
  });
});
