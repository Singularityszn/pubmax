import { expect, it } from "vitest";

import {
  bindDeviceAccountOwner, DEVICE_ACCOUNT_OWNER_KEY, markGuestTab, releaseDeviceAccountOwner, setAsideDeviceOwnerPlan,
} from "@/lib/deviceAccountIdentity";
import { noteLinkSignIn, noteTabSignIn } from "@/lib/guestPlanProof";
import { noteResetSignIn } from "@/lib/passwordResetProof";
import { holdGuestPlanForTabSignIn, keepTabPlanForSignIn, showTabPlan } from "@/lib/planSignIn";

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

const token = (userId: string) => `h.${btoa(JSON.stringify({ sub: userId }))}.s`;
const ROUTE = "pubmax:plan-route-draft:v2";
const NOTICE = "pubmax:guest-plan-cleared:v1";
const DRAFT = "pubmax:plan-draft:v2";
const draft = (stops: object[], acceptedAnchor?: object) => JSON.stringify({ draft: { title: "", conciergeQuery: "words", stops, acceptedAnchor } });
/** A guest's route is on the device, from a tab that is closed now. This is a new tab that did not show it. */
function closedTabsPlan(owner: string | null = null, waiting: Record<string, string> = {}) {
  const local = sweepableStorage(owner ? { [DEVICE_ACCOUNT_OWNER_KEY]: owner } : {});
  const session = sweepableStorage();
  setAsideDeviceOwnerPlan(local, session, true);
  markGuestTab(local, session, true);
  local.setItem(ROUTE, "guest route");
  for (const [key, value] of Object.entries(waiting)) session.setItem(key, value);
  return { local, session };
}
function signInHere(local: ReturnType<typeof sweepableStorage>, session: ReturnType<typeof sweepableStorage>, userId = "user-a") {
  keepTabPlanForSignIn(local, session);
  noteTabSignIn(session, token(userId));
  return holdGuestPlanForTabSignIn(local, session, token(userId));
}

it.each([
  ["with nothing else in the tab", {}, "user-a"],
  ["with a request from the Pal or the map", { "pubmax:ask-plan-draft:v1": "a request" }, "user-a"],
  ["with a kept pub", { "pubmax:planning-intent:v1": "a pub" }, "user-a"],
  ["with an imported list", { "pubmax:pub-import-review:v1": "a list" }, "user-a"],
  ["with only words typed here", { [DRAFT]: draft([]) }, "user-a"],
  ["with a draft of only the kept pub", { [DRAFT]: draft([{ venueId: "v1", venueName: "Pub" }], { venueId: "v1" }) }, "user-a"],
  ["with their own route in this tab", { [DRAFT]: draft([{ venueId: "v1", venueName: "Pub" }]) }, null],
])("a Plan from a closed tab never goes in silence at a sign-in %s", (_, waiting, notice) => {
  const { local, session } = closedTabsPlan(null, waiting);
  signInHere(local, session);
  bindDeviceAccountOwner("user-a", local, session);
  expect([local.getItem(ROUTE), session.getItem(NOTICE)]).toEqual([null, notice]);
});

it.each([["the owner who comes back", "user-a"], ["another account than the owner", "user-b"]])("says so too for %s after a session that ended, whichever tab binds first", (_, owner) => {
  for (const otherFirst of [false, true]) {
    const { local, session } = closedTabsPlan(owner);
    signInHere(local, session);
    if (otherFirst) bindDeviceAccountOwner("user-a", local, sweepableStorage());
    bindDeviceAccountOwner("user-a", local, session);
    expect([local.getItem(ROUTE), session.getItem(NOTICE)]).toEqual([null, "user-a"]);
  }
});

it("says so in the fresh tab of an emailed link, and after a password reset", async () => {
  const link = closedTabsPlan();
  const opened = sweepableStorage();
  noteLinkSignIn(link.local, "link", token("user-a"));
  signInHere(link.local, opened);
  const reset = closedTabsPlan();
  const takeBack = await noteResetSignIn(reset.local, reset.session, { access_token: token("user-a"), user: { email: "a@example.test" } });
  expect([opened.getItem(NOTICE), reset.session.getItem(NOTICE)]).toEqual(["user-a", "user-a"]);
  takeBack();
  expect([reset.local.getItem(ROUTE), reset.session.getItem(NOTICE)]).toEqual(["guest route", null]);
});

it.each(["stays when the page showed it", "stays after a sign-in that failed", "is the owner's own while they are signed in"])("has no notice when the Plan %s", (when) => {
  const { local, session } = when.startsWith("is the owner") ? { local: sweepableStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-b", [ROUTE]: "guest route" }), session: sweepableStorage() } : closedTabsPlan();
  if (when.endsWith("showed it")) showTabPlan(local, session, { [ROUTE]: "guest route" });
  const takeBack = signInHere(local, session);
  if (when.endsWith("failed")) takeBack();
  else if (when.endsWith("showed it")) bindDeviceAccountOwner("user-a", local, session);
  expect([local.getItem(ROUTE), session.getItem(NOTICE)]).toEqual(["guest route", null]);
});

it.each([
  ["goes when the next sign-in of that account keeps a new Plan", "user-a", true, true, null],
  ["comes back when that sign-in fails", "user-a", true, false, "user-a"],
  ["stays when that account signs in again with no Plan", "user-a", false, true, "user-a"],
  ["stays for its own account when another one signs in and keeps a Plan", "user-b", true, true, "user-a"],
] as const)("an unread notice %s", (_, userId, plans, installed, notice) => {
  const { local, session } = closedTabsPlan();
  signInHere(local, session);
  bindDeviceAccountOwner("user-a", local, session);
  releaseDeviceAccountOwner(local, session);
  markGuestTab(local, session, true);
  if (plans) {
    session.setItem(DRAFT, draft([{ venueId: "v1", venueName: "Pub" }]));
    local.setItem(ROUTE, "new route");
    showTabPlan(local, session, { [ROUTE]: "new route" });
  }
  const takeBack = signInHere(local, session, userId);
  if (installed) bindDeviceAccountOwner(userId, local, session);
  else takeBack();
  expect([local.getItem(ROUTE), session.getItem(NOTICE)]).toEqual([plans ? "new route" : null, notice]);
});
