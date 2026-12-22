// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";

import { setProviderAuthState, setProviderIdentity } from "@/lib/authProviderRevision";
import {
  bindDeviceAccountOwner,
  emitDeviceIdentityChanged,
  markGuestTab,
  releaseDeviceAccountOwner,
} from "@/lib/deviceAccountIdentity";
import { noteTabSignIn } from "@/lib/guestPlanProof";
import { keepLiveTabRoute, readLiveTabRoute } from "@/lib/liveTabRoute";
import { TAB_ROUTE_KEY } from "@/lib/tabRoute";

const local = localStorage, session = sessionStorage;
const route = "/map?mode=build&pubs=v1,v2", other = "/map?mode=build&pubs=v3,v4";

/** The provider answers before the device is bound, as it does in AuthProvider. */
function arrive(userId: string, here = false) {
  if (here) noteTabSignIn(session, `h.${btoa(JSON.stringify({ sub: userId }))}.s`);
  setProviderAuthState("supabase", "authenticated");
  setProviderIdentity("supabase", userId);
  if (bindDeviceAccountOwner(userId, local, session)) emitDeviceIdentityChanged();
}
function nobodyHere() {
  setProviderAuthState("supabase", "signed-out");
  setProviderIdentity("supabase", null);
  markGuestTab(local, session);
}

beforeEach(() => { local.clear(); session.clear(); nobodyHere(); });

it("keeps a guest's route for the account that signs in from this tab, and for nobody after it", () => {
  keepLiveTabRoute(route);
  arrive("account-a", true);
  expect(readLiveTabRoute()).toBe(route);
  arrive("account-b");
  expect(session.getItem(TAB_ROUTE_KEY)).toBeNull();
  keepLiveTabRoute(route);
  releaseDeviceAccountOwner(local, session);
  expect(session.getItem(TAB_ROUTE_KEY)).toBeNull();
});

it("the kept route follows the live session", () => {
  arrive("account-a");
  keepLiveTabRoute(route);
  nobodyHere();
  expect(readLiveTabRoute()).toBeNull();
  // The same address, opened again, stays the account's.
  keepLiveTabRoute(route);
  expect(readLiveTabRoute()).toBeNull();
  arrive("account-a");
  expect(readLiveTabRoute()).toBe(route);
  nobodyHere();
  keepLiveTabRoute(other);
  expect(readLiveTabRoute()).toBe(other);
  arrive("account-a");
  expect(session.getItem(TAB_ROUTE_KEY)).toBeNull();
  nobodyHere();
  keepLiveTabRoute(other);
  arrive("account-b", true);
  expect(readLiveTabRoute()).toBe(other);
});

it.each([
  ["the account", () => arrive("account-a"), "account-a"],
  ["a guest", nobodyHere, null],
])("holds a route until it is known who is here: %s", (_who, answer, owner) => {
  arrive("account-a");
  setProviderAuthState("supabase", "unresolved");
  keepLiveTabRoute(route);
  expect([readLiveTabRoute(), session.getItem(TAB_ROUTE_KEY)]).toEqual([null, null]);
  answer();
  expect(readLiveTabRoute()).toBe(route);
  expect(JSON.parse(session.getItem(TAB_ROUTE_KEY)!).owner).toBe(owner);
});
