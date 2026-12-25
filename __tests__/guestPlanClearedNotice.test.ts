import { expect, it } from "vitest";

import {
  bindDeviceAccountOwner, DEVICE_ACCOUNT_OWNER_KEY, markGuestTab, setAsideDeviceOwnerPlan,
} from "@/lib/deviceAccountIdentity";
import { noteTabSignIn } from "@/lib/guestPlanProof";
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

it.each(["stays when the page showed it", "stays after a sign-in that failed", "is the owner's own while they are signed in"])("has no notice when the Plan %s", (when) => {
  const { local, session } = when.startsWith("is the owner") ? { local: sweepableStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-b", [ROUTE]: "guest route" }), session: sweepableStorage() } : closedTabsPlan();
  if (when.endsWith("showed it")) showTabPlan(local, session, { [ROUTE]: "guest route" });
  const takeBack = signInHere(local, session);
  if (when.endsWith("failed")) takeBack();
  else if (when.endsWith("showed it")) bindDeviceAccountOwner("user-a", local, session);
  expect([local.getItem(ROUTE), session.getItem(NOTICE)]).toEqual(["guest route", null]);
});
