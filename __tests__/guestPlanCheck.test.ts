// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { prepareAuthCallbackSession } from "@/lib/authCallbackClient";
import { bindDeviceAccountOwner, markGuestTab } from "@/lib/deviceAccountIdentity";
import { GUEST_PLAN_CHECK_MS, guestPlanCheckedFirst, readGuestPlanCheck } from "@/lib/guestPlanCheck";
import { LINK_SIGN_IN_KEY, noteLinkSignIn, noteTabAttempt } from "@/lib/guestPlanProof";
import { keepGuestPlanForSignIn } from "@/lib/planSignIn";

const PLAN = "pubmax:plan-draft:v2";
const token = (userId: string) => `h.${btoa(JSON.stringify({ sub: userId }))}.s`;
const arrive = guestPlanCheckedFirst<{ user: { id: string } }>((_event, session) => {
  if (session) bindDeviceAccountOwner(session.user.id, localStorage, sessionStorage);
});
function proof(userId: string, attempt = "guest-link") {
  noteLinkSignIn(localStorage, attempt, token(userId));
  window.dispatchEvent(new StorageEvent("storage"));
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  markGuestTab(localStorage, sessionStorage);
  sessionStorage.setItem(PLAN, "guest request");
});
afterEach(() => { vi.runAllTimers(); vi.useRealTimers(); });

function askForLink() {
  keepGuestPlanForSignIn(localStorage, sessionStorage);
  noteTabAttempt(sessionStorage, "guest-link", Date.now() + 60 * 60_000);
}

it.each([0, 400, 1_500])("keeps the guest's Plan when the proof of their link comes %s ms after the account", (delay) => {
  askForLink();
  arrive("SIGNED_IN", { user: { id: "user-a" } });
  expect(readGuestPlanCheck()).toBe(true);
  vi.advanceTimersByTime(delay);
  proof("user-a");
  expect(readGuestPlanCheck()).toBe(false);
  expect(sessionStorage.getItem(PLAN)).toBe("guest request");
  expect(sessionStorage.getItem("pubmax:tab-account-owner:v1")).toBe("user-a");
});

it.each([["never comes", () => {}], ["names another account", () => proof("user-a")], ["names another link", () => proof("user-b", "another-link")]])(
  "clears the Plan when the wait ends and the proof %s, and a later proof brings nothing back", (_, meanwhile) => {
    askForLink();
    arrive("SIGNED_IN", { user: { id: "user-b" } });
    meanwhile();
    vi.advanceTimersByTime(GUEST_PLAN_CHECK_MS - 1);
    expect(sessionStorage.getItem("pubmax:tab-account-owner:v1")).toBeNull();
    vi.advanceTimersByTime(1);
    expect(sessionStorage.getItem(PLAN)).toBeNull();
    proof("user-b");
    expect(sessionStorage.getItem(PLAN)).toBeNull();
  },
);

it("gives a phone that slept through the wait one more", () => {
  askForLink();
  arrive("SIGNED_IN", { user: { id: "user-a" } });
  vi.setSystemTime(Date.now() + 10 * 60_000);
  vi.advanceTimersByTime(GUEST_PLAN_CHECK_MS);
  proof("user-a");
  expect(sessionStorage.getItem(PLAN)).toBe("guest request");
});

it("does not wait in a tab that asked for no link", () => {
  arrive("SIGNED_IN", { user: { id: "user-b" } });
  expect(readGuestPlanCheck()).toBe(false);
  expect(sessionStorage.getItem(PLAN)).toBeNull();
});

it.each([true, false])("leaves proof only for a link that signed someone in (%s)", async (works) => {
  const auth = { setSession: async () => ({ data: { session: works ? {} : null }, error: works ? null : new Error("offline") }) };
  await prepareAuthCallbackSession(auth as never, { accessToken: token("user-a"), refreshToken: "r" } as never, true, vi.fn(), vi.fn(), "guest-link");
  expect(localStorage.getItem(LINK_SIGN_IN_KEY) !== null).toBe(works);
});
