// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/supabase")>(),
  isSupabaseConfigured: () => false,
  requiresSupabaseStore: () => false,
}));
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/pintDrops", () => ({ isLimited: async () => false }));
vi.mock("@/lib/authServer", () => ({ callerUserId: async (request: Request) => request.headers.get("x-test-user") }));
const network = vi.hoisted(() => ({ send: null as null | ((init: RequestInit) => Promise<Response>) }));
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: (_url: string, init: RequestInit) => network.send!(init) }));

import { GET, POST, PUT } from "@/app/api/me/pending-plan-recaps/route";
import { DEVICE_ACCOUNT_OWNER_KEY } from "@/lib/deviceAccountIdentity";
import { __resetPendingPlanRecapStore, pendingPlanRecapStore } from "@/lib/pendingPlanRecapStore";
import {
  adoptAccountRecap,
  beginRecapWrite,
  readPendingPlanRecap,
  resolvePendingPlanRecap,
  writePendingPlanRecap,
  type AccountPlanRecap,
  type PendingPlanRecap,
} from "@/lib/planRecap";
import { choosePendingPlanRecap, discardPendingPlanRecapFromAccount, syncPendingPlanRecapToAccount } from "@/lib/planRecapSync.client";

const PLAN = "6ab5ca40-836b-4970-9477-d1779fdd31ab";
const recap = (caption: string): PendingPlanRecap => ({
  version: 1, planId: PLAN, completionId: "completion-1", title: "Thursday", ending: "get_home", endingSelection: null,
  completedAt: "2026-07-16T23:00:00.000Z", routeRevision: 1, savedAt: "2026-07-16T23:01:00.000Z",
  stops: [{ venueId: "pub", venueName: "First Pub", position: 0, caption }],
});

let account = "one";
const phones = new Map<string, Array<[string, string]>>();
let inHand = "A";

function hold(phone: string, owner = "one") {
  phones.set(inHand, Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)!]));
  localStorage.clear();
  for (const [key, value] of phones.get(phone) ?? []) localStorage.setItem(key, value);
  localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, owner);
  [inHand, account] = [phone, owner];
}

const server = (init: RequestInit = {}) => {
  const request = new Request("http://localhost/api/me/pending-plan-recaps", {
    ...init, signal: null, headers: { "content-type": "application/json", "x-test-user": account },
  });
  return init.method === "PUT" ? PUT(request) : init.method === "POST" ? POST(request) : GET(request);
};

async function write(caption: string) {
  writePendingPlanRecap(recap(caption));
  return syncPendingPlanRecapToAccount(readPendingPlanRecap(PLAN)!);
}

/** What the night card does when it opens. It leaves before the 900 ms save unless `stay`. */
async function open(stay = false) {
  const { drafts } = await (await server()).json() as { drafts: AccountPlanRecap[] };
  const local = readPendingPlanRecap(PLAN);
  const owned = drafts[0] ?? null;
  const choice = choosePendingPlanRecap({ local, owned, typedDuringRead: false });
  if (owned && choice.discardOwned) await discardPendingPlanRecapFromAccount(PLAN, owned.completionId, [owned.revision]);
  if (owned && choice.adoptOwned) adoptAccountRecap(owned);
  if (choice.recap && choice.recap !== local) writePendingPlanRecap(choice.recap);
  if (choice.recap && stay) await syncPendingPlanRecapToAccount(choice.recap);
  return choice.recap?.stops[0]!.caption ?? null;
}

async function discard() {
  const shown = readPendingPlanRecap(PLAN)!;
  resolvePendingPlanRecap(shown, "discarded");
  await discardPendingPlanRecapFromAccount(PLAN, shown.completionId);
}

const stored = async (owner = "one") => (await pendingPlanRecapStore().list(owner)).map((draft) => draft.stops[0]!.caption);

beforeEach(() => {
  phones.clear();
  localStorage.clear();
  __resetPendingPlanRecapStore();
  network.send = server;
  inHand = "A";
  hold("A");
});

it.each(["new words", "the discarded words", "words phone A showed before"])(
  "keeps phone B's later recap when phone A discarded and opens twice: %s",
  async (kind) => {
    await write("seen before");
    await write("discarded");
    await discard();
    expect(await stored()).toEqual([]);

    const words = { "new words": "from B", "the discarded words": "discarded" }[kind] ?? "seen before";
    hold("B");
    expect(await write(words)).toBe(true);
    hold("A");
    for (const stay of [false, false, true, false]) {
      expect(await open(stay)).toBe(words);
      expect(await stored()).toEqual([words]);
    }
    // Opening on A wrote nothing, so B can still edit its own revision.
    hold("B");
    expect(await write("B edits again")).toBe(true);
    expect(await stored()).toEqual(["B edits again"]);
  },
);

it("discards again a revision that landed late or whose discard was lost", async () => {
  let land = () => Promise.resolve(new Response());
  network.send = async (init) => {
    if (init.method === "PUT") land = () => server(init);
    throw new TypeError("offline");
  };
  await write("late");
  await discard();
  network.send = server;
  await land();
  expect(await stored()).toEqual(["late"]);
  expect(await open()).toBeNull();
  expect(await stored()).toEqual([]);
});

it("ignores the late answer to an earlier write, and a later revert still reaches the account", async () => {
  await write("first");
  const answers: Array<() => void> = [];
  network.send = async (init) => {
    const response = await server(init);
    return new Promise<Response>((resolve) => answers.push(() => resolve(response)));
  };
  const second = write("second");
  await vi.waitFor(() => expect(answers).toHaveLength(1));
  const third = write("third");
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  answers[0]!();
  await second;
  network.send = server;
  expect(await write("second")).toBe(true);
  expect(await stored()).toEqual(["second"]);
  answers[1]!();
  await third;
  expect(await open(true)).toBe("second");
  expect(await stored()).toEqual(["second"]);
});

it("never parks or discards one account's recap as another", async () => {
  await write("private to one");
  hold("A", "two");
  expect(await syncPendingPlanRecapToAccount(readPendingPlanRecap(PLAN)!)).toBe(false);
  await discard();
  expect(await stored("two")).toEqual([]);

  hold("A", "one");
  expect(await open()).toBe("private to one");
  expect(await stored()).toEqual(["private to one"]);
});

it("keeps the account draft when the recap page saves different notes from this device", async () => {
  await write("account draft");
  const chosen = recap("device draft");
  writePendingPlanRecap(chosen);
  resolvePendingPlanRecap(chosen, "saved");
  expect(await open()).toBe("account draft");
  expect(await stored()).toEqual(["account draft"]);
});

it("keeps words that changed on this phone while an earlier version was being saved", async () => {
  await write("sent");
  const sent = beginRecapWrite(recap("sent"));
  writePendingPlanRecap(recap("typed after"));
  resolvePendingPlanRecap(recap("sent"), "saved", sent);
  expect(readPendingPlanRecap(PLAN)?.stops[0]?.caption).toBe("typed after");
});
