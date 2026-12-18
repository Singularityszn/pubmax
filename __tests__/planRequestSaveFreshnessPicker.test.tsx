// @vitest-environment jsdom

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/components/plan/usePlanActionAccount", () => ({ usePlanActionAccount: () => () => true, usePlanActionRecovery: () => false }));
vi.mock("next/link", () => ({
  default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) =>
    createElement("a", { href, className }, children),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/plan",
  useRouter: () => ({
    back: () => undefined,
    forward: () => undefined,
    refresh: () => undefined,
    push: () => undefined,
    replace: () => undefined,
    prefetch: () => Promise.resolve(),
  }),
}));
const authSeedFixture = vi.hoisted(() => ({
  user: null as { id: string; user_metadata?: Record<string, unknown> } | null,
  handle: null as string | null,
  identityResolved: true,
}));
vi.mock("@/lib/authClient", async (original) => (await import("./helpers/planComposerHarness")).composerAuthClientMock(await original<typeof import("@/lib/authClient")>(), () => !!authSeedFixture.user));
vi.mock("@/lib/abortableDelay", async (original) => (await import("./helpers/planComposerHarness")).composerDelayMock(await original<typeof import("@/lib/abortableDelay")>()));
vi.mock("@/lib/authedFetch", async (original) => (await import("./helpers/planComposerHarness")).composerAuthMocks(
  await original<typeof import("@/lib/authedFetch")>(), () => ({ signedIn: !!authSeedFixture.user, identityResolved: authSeedFixture.identityResolved }),
));
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ ...authSeedFixture, session: null, loading: false }),
}));
vi.mock("@/components/plan/PlanCultureOpener", () => ({ default: () => null }));
vi.mock("@/components/wanted/WantedPlanChips", () => ({ default: () => null }));
vi.mock("@/components/plan/PlanRouteMiniMap", () => ({ default: () => null }));
vi.mock("@/lib/analytics", () => ({ trackEvent: () => undefined, trackMeaningfulCoreAction: () => undefined, laneSourceFromSearch: () => null }));
import { settlePlanComposer as settle } from "./helpers/planComposerHarness";
import { createPlanIntakeDraft, PLAN_INTAKE_STORAGE_KEY, readPlanIntakeDraftWithMetadata, skipRemainingPlanIntake, writePlanIntakeDraft } from "@/lib/planIntake";
import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { setProviderIdentity } from "@/lib/authProviderRevision";
import { bindDeviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { rememberLastCrew } from "@/lib/lastCrew";
import { PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY } from "@/lib/planRouteDraft";
import { acceptMapVenue } from "@/lib/mapAcceptance";
import { parsePlanGenerationIntake } from "@/lib/planGenerationIntake";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { registerPlanSaveSuite, GENERATED, START, T0, acceptanceRecords, attemptRouteSave, blockStorageWrites, editInput, editTuneControl, fetchMock, generateAcceptedRouteForLock, generateFromDescription, generateProofRoute, generateWithServerContext, generatedProofFixture, lockButton, mountComposer, openTune, pinClock, reconciledGenerationContext, rejectRouteWrites, remountComposer, saveRoute, seedReadableBlankHostRequest, seedTuneRoute, sortAgainFromTune } from "./helpers/planRequestSaveHarness";

registerPlanSaveSuite(authSeedFixture);

it.each([false, true])("updates successive typed stop counts while preserving real picker override: %s", async (picker) => {
  pinClock();
  await mountComposer();
  await editInput("#plan-describe-first-query", "One pub in Clapham tonight");
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Plan it")!.click());
  await settle();
  await openTune();
  if (picker) {
    await editTuneControl("stops", "2");
    await editTuneControl("stops", "1");
  }
  await editInput("#plan-concierge-query", "Six pubs in Clapham tonight");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(picker ? 1 : 6);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCount).toBe(picker ? 1 : 6);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCountSource).toBe(picker ? "picker" : "text");
  await remountComposer();
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe(picker ? "1" : "6");
  await editInput("#plan-concierge-query", "Clapham tonight");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(picker ? 1 : 6);
});

it.each([
  { preset: "late_night", expected: "2026-11-04T22:30" },
  { preset: "evening", expected: "2026-11-04T22:30" },
  { preset: "after_work", expected: "2026-11-04T17:30" },
])("keeps the displayed future date with no intake preset for $preset", async ({ preset, expected }) => {
  pinClock();
  generateWithServerContext();
  await generateFromDescription();
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers.timeWindow ?? null).toBeNull();
  await editInput("#plan-time", "2026-11-04T22:30");
  await openTune();
  await editTuneControl("time", preset);
  expect(document.querySelector<HTMLInputElement>("#plan-time")?.value).toBe(expected);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.startTime).toBe(expected);
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers.exactStartIso).toBe(`${expected}:00.000Z`);
  await sortAgainFromTune();
  const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
  const request = JSON.parse(String(post[1]?.body));
  const parsed = parsePlanGenerationIntake(request.intake, new Date(T0));
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.message);
  expect(parsed.value.handoff.timeWindow?.exactStartIso).toBe(`${expected}:00.000Z`);
  await remountComposer();
  expect(document.querySelector<HTMLInputElement>("#plan-time")?.value).toBe(expected);
  expect(await saveRoute()).toMatchObject({ startTime: `${expected}:00.000Z`, context: { daypart: preset } });
});

it.each(["text", "picker"] as const)("keeps %s origin in both stores and out of the generation API", async (source) => {
  const advance = pinClock();
  await generateFromDescription("One pub in Clapham tonight");
  await openTune();
  advance(1000);
  if (source === "picker") await editTuneControl("stops", "2");
  await editInput("#plan-concierge-query", "Six pubs in Clapham tonight");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(source === "picker" ? 2 : 6);
  const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
  const body = JSON.parse(String(post[1]?.body));
  expect(body.intake).not.toHaveProperty("stopCountSource");
  expect(body.context).not.toHaveProperty("stopCountSource");
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers.stopCountSource).toBe(source);
});

it.each([
  { blocked: "localStorage", source: "text" },
  { blocked: "sessionStorage", source: "text" },
  { blocked: "localStorage", source: "picker" },
  { blocked: "sessionStorage", source: "picker" },
] as const)("recovers $source authority when $blocked writes fail", async ({ blocked, source }) => {
  const advance = pinClock();
  await generateFromDescription("One pub in Clapham tonight");
  const oldLocal = readPlanIntakeDraftWithMetadata(localStorage);
  const oldSession = readPlanDraftEnvelope(sessionStorage);
  blockStorageWrites(blocked);
  await openTune();
  advance(1000);
  if (source === "picker") await editTuneControl("stops", "5");
  await editInput("#plan-concierge-query", "Six pubs in Clapham tonight");
  await sortAgainFromTune();
  const count = source === "picker" ? 5 : 6;
  if (blocked === "localStorage") {
    expect(readPlanIntakeDraftWithMetadata(localStorage)).toEqual(oldLocal);
    expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({ requestedStopCount: count, requestedStopCountSource: source });
  } else {
    expect(readPlanDraftEnvelope(sessionStorage)).toEqual(oldSession);
    expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers).toMatchObject({ stopCount: count, stopCountSource: source });
    expect(document.body.textContent).toContain("description could not be saved");
  }
  advance(2000);
  await remountComposer();
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe(String(count));
  await editInput("#plan-concierge-query", "Two pubs in Clapham tonight");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(source === "picker" ? 5 : 2);
});

it("retains in-memory picker origin and reports failure when both stores reject it", async () => {
  pinClock();
  await generateFromDescription("One pub in Clapham tonight");
  blockStorageWrites("localStorage");
  blockStorageWrites("sessionStorage");
  await openTune();
  await editTuneControl("stops", "5");
  await editInput("#plan-concierge-query", "Six pubs in Clapham tonight");
  expect(document.body.textContent).toContain("could not be saved");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(5);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({ requestedStopCount: 1, requestedStopCountSource: "text" });
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers).toMatchObject({ stopCount: 1, stopCountSource: "text" });
});

it.each(["url", "session"] as const)("does not treat initial %s text as a picker event", async (channel) => {
  pinClock();
  if (channel === "url") window.history.replaceState({}, "", "/plan?describe=One%20pub%20in%20Clapham%20tonight");
  else sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({ query: "One pub in Clapham tonight" }));
  await mountComposer();
  await editInput("#plan-describe-first-query", "Six pubs in Clapham tonight");
  expect(document.querySelector<HTMLButtonElement>("[aria-label='Number of pub stops'] [aria-pressed='true']")?.textContent).toBe("6");
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Plan it")!.click());
  await settle();
  expect(reconciledGenerationContext().stopCount).toBe(6);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({ requestedStopCount: 6, requestedStopCountSource: "text" });
});

it.each(["v1", "v2"] as const)("retains explicit picker priority after %s-only recovery", async (format) => {
  const advance = pinClock();
  seedTuneRoute("map-generated");
  blockStorageWrites("localStorage");
  const storage = sessionStorage;
  const rejectedKey = format === "v1" ? PLAN_DRAFT_V2_KEY : PLAN_DRAFT_KEY;
  vi.stubGlobal("sessionStorage", {
    getItem: storage.getItem.bind(storage),
    setItem: (key: string, value: string) => {
      if (key === rejectedKey) throw new DOMException("Storage is full", "QuotaExceededError");
      storage.setItem(key, value);
    },
    removeItem: storage.removeItem.bind(storage), clear: storage.clear.bind(storage),
    key: storage.key.bind(storage), get length() { return storage.length; },
  } satisfies Storage);
  await mountComposer();
  await openTune();
  await editTuneControl("stops", "6");
  await editTuneControl("stops", "3");
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await settle();
  advance(1000);
  await editInput("#plan-title", "Our next night");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({
    title: "Our next night", requestedStopCount: 3, requestedStopCountSource: "picker",
  });
  expect(storage.getItem(rejectedKey)).toBeNull();
  expect(readPlanIntakeDraftWithMetadata(localStorage)).toBeNull();
  advance(2000);
  await remountComposer();
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("3");
  await editInput("#plan-concierge-query", "Five pubs in Clapham tonight");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(3);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({
    requestedStopCount: 3, requestedStopCountSource: "picker",
    stops: [{ venueId: "venue-a", venueName: "Pub A" }],
  });
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("3");
});

it.each(["text", "picker"] as const)("recovers %s origin from session without intake", async (source) => {
  pinClock();
  await generateFromDescription("One pub in Clapham tonight");
  if (source === "picker") {
    await openTune();
    await editTuneControl("stops", "1");
  }
  localStorage.removeItem(PLAN_INTAKE_STORAGE_KEY);
  await remountComposer();
  await openTune();
  await editInput("#plan-concierge-query", "Six pubs in Clapham tonight");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(source === "picker" ? 1 : 6);
});

it.each([
  { sessionAge: 0, intakeAge: 1, source: "picker", expected: 1 },
  { sessionAge: 1, intakeAge: 0, source: "text", expected: 6 },
  { sessionAge: 0, intakeAge: 0, source: "text", expected: 6 },
])("restores count and origin together for save ages $sessionAge/$intakeAge", async ({ sessionAge, intakeAge, source, expected }) => {
  const advance = pinClock();
  await generateFromDescription("One pub in Clapham tonight");
  const session = readPlanDraftEnvelope(sessionStorage)!.draft;
  const intake = readPlanIntakeDraftWithMetadata(localStorage)!.draft;
  writePlanDraftEnvelope({ ...session, requestedStopCountSource: "text" }, "manual", sessionStorage, T0 + sessionAge);
  writePlanIntakeDraft({ ...intake, answers: { ...intake.answers, stopCountSource: "picker" } }, localStorage, T0 + intakeAge);
  advance(2);
  await remountComposer();
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("1");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCountSource).toBe(source);
  await editInput("#plan-concierge-query", "Six pubs in Clapham tonight");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(expected);
});

it.each(["unknown", "conflict", "legacy"] as const)("does not borrow local picker origin for a %s session request", async (mode) => {
  pinClock();
  await generateFromDescription("One pub in Clapham tonight");
  const session = readPlanDraftEnvelope(sessionStorage)!.draft;
  const intake = readPlanIntakeDraftWithMetadata(localStorage)!.draft;
  writePlanDraftEnvelope({ ...session, requestedStopCountSource: undefined }, "manual", sessionStorage, T0);
  writePlanIntakeDraft({ ...intake, answers: { ...intake.answers, stopCountSource: "picker" } }, localStorage, T0);
  if (mode !== "unknown") sessionStorage.setItem("pubmaxx:plan-draft:v1", JSON.stringify({ ...session, requestedStopCountSource: "picker" }));
  if (mode === "legacy") {
    sessionStorage.removeItem("pubmax:plan-draft:v2");
    localStorage.removeItem(PLAN_ROUTE_DRAFT_KEY);
    localStorage.removeItem(PLAN_ROUTE_DRAFT_V2_KEY);
  }
  await remountComposer();
  if (mode !== "legacy") await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("1");
  await editInput("#plan-concierge-query", "Six pubs in Clapham tonight");
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find((button) => button.textContent === (mode === "legacy" ? "Make a plan" : "Plan it again"))!.click());
  await settle();
  expect(reconciledGenerationContext().stopCount).toBe(6);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCountSource).toBe("text");
});

it.each([undefined, "unknown", "Picker", 1, {}, null])("keeps invalid or missing source unprivileged after reload: %s", async (source) => {
  pinClock();
  await generateFromDescription("One pub in Clapham tonight");
  for (const key of ["pubmaxx:plan-draft:v1", "pubmax:plan-draft:v2"]) {
    const record = JSON.parse(sessionStorage.getItem(key)!);
    const draft = key.endsWith("v2") ? record.draft : record;
    draft.requestedStopCountSource = source;
    sessionStorage.setItem(key, JSON.stringify(record));
  }
  const intake = JSON.parse(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)!);
  intake.draft.answers.stopCountSource = source;
  localStorage.setItem(PLAN_INTAKE_STORAGE_KEY, JSON.stringify(intake));
  await remountComposer();
  expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
  await openTune();
  await editInput("#plan-concierge-query", "Six pubs in Clapham tonight");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(6);
});

it("keeps deliberate add and remove counts distinct from picker events after reload", async () => {
  pinClock();
  await generateFromDescription("One pub in Clapham tonight");
  await act(async () => { [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent === "Add more pubs")?.click(); });
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Add another stop")!.click());
  await settle();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({ requestedStopCount: 2, requestedStopCountSource: "route-edit" });
  await remountComposer();
  await openTune();
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(2);
  await act(async () => { [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent === "Add more pubs")?.click(); });
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Add another stop")!.click());
  await settle();
  await act(async () => document.querySelector<HTMLButtonElement>("[aria-label='Remove stop 2']")!.click());
  await settle();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({ requestedStopCount: 1, requestedStopCountSource: "route-edit" });
  await remountComposer();
  await openTune();
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(1);
});

it.each([
  {selector:"#plan-title", value:"Our next night"},
])("retains the generated route after a request-only $selector edit and reload", async ({selector,value}) => {
  const advance = pinClock();
  const generated = generatedProofFixture();
  fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(String(input).includes("/api/plans/generate") ? generated : []), {status:200,headers:{"content-type":"application/json"}}));
  await generateFromDescription();
  const originalRoute = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
  advance(1000);
  await editInput(selector, value);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(originalRoute);
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    savedAt: "2026-11-03T12:00:01.000Z",
    draft: { routeReference: { savedAt: "2026-11-03T12:00:00.000Z", operationKey: "proof-operation" } },
  });
  expect(document.body.textContent).not.toContain("could not be saved");
  advance(2000);
  await remountComposer();
  expect(document.querySelector("#plan-lock-hint")?.textContent ?? "").not.toContain("Refresh the route");
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(originalRoute);
  expect(await saveRoute()).toMatchObject({ groundingProof: generated.groundingProof, context: generated.inferredContext });
});

it("prevents locking the prior three-stop route after confirming a new one-pub session Ask", async () => {
  const advance = pinClock();
  const generated = generatedProofFixture(3);
  fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(String(input).includes("/api/plans/generate") ? generated : []), {status:200,headers:{"content-type":"application/json"}}));
  await generateFromDescription();
  sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({query:"One pub in Clapham tonight"}));
  advance(1000);
  await remountComposer();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCount).toBe(1);
  await act(async () => document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit());
  const writes = fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans");
  expect(writes).toHaveLength(0);
  expect(document.querySelector("#plan-lock-hint")?.textContent).toContain("Refresh the route");
});

// One Lock at a time owns the composer. While it runs the route cannot change
// under it, and a Lock the server refuses for its route or key leaves a route
// that must be refreshed, never one that sends the same refusal again.
describe("Lock owns the composer while it runs", () => {
  const creations = () => fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans");
  const generations = () => fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate"));
  const displayedStops = () => [...document.querySelectorAll(".planStop__name")].map((node) => node.textContent);
  const storedRoute = () => JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find((candidate) => candidate.textContent?.includes(text));
  function pendingCreation(generated: { stops: { venueId: string; venueName: string }[]; groundingProof: string }) {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { finish = resolve; });
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input) === "/api/plans") return pending;
      if (init?.method === "PATCH") return Response.json({});
      return Response.json(String(input).includes("/api/plans/generate") ? generated : []);
    });
    return finish;
  }
  const created = (stops: { venueId: string; venueName: string }[]) => Response.json({
    created: true, grounded: true, memberToken: "lock-host",
    plan: { plan: { id: "lock-plan", status: "draft" }, stops },
  });
  async function lockableRoute() {
    pinClock();
    const generated = await generateProofRoute(3);
    await vi.waitFor(() => expect(displayedStops()).toEqual(["Pub A", "Pub B", "Pub C"]));
    return generated;
  }

  it.each([true, false].flatMap((proofBound) => ["#plan-title"].map((selector) => ({ proofBound, selector }))))(
    "handles a changed $selector after a lost response, proof bound: $proofBound",
    async ({ proofBound, selector }) => {
      pinClock();
      if (proofBound) {
        await generateProofRoute(3);
      } else {
        expect(acceptMapVenue({ cityId: "london", acceptedVenueId: "venue-new" }).accepted).toBe(true);
        writePlanIntakeDraft(skipRemainingPlanIntake(createPlanIntakeDraft()), localStorage, T0);
        fetchMock.mockImplementation(async () => Response.json([{ id: "venue-new", name: "New Pub" }]));
        await mountComposer();
        await editInput("#plan-title", "Our night");
      }
        fetchMock.mockImplementation(async (input) => {
        if (String(input) === "/api/plans") throw new TypeError("Response lost");
        return Response.json([{ id: "venue-new", name: "New Pub" }]);
      });
      await act(async () => lockButton().click());
      await vi.waitFor(() => expect(document.querySelector("#plan-composer-error")?.textContent).toContain("Response lost"));
      const firstKey = new Headers(creations()[0]![1]?.headers).get("idempotency-key");
      expect(firstKey).toEqual(expect.any(String));
      await remountComposer();
      await act(async () => lockButton().click());
      await vi.waitFor(() => expect(creations()).toHaveLength(2));
      expect(new Headers(creations()[1]![1]?.headers).get("idempotency-key")).toBe(firstKey);
      await vi.waitFor(() => expect(lockButton().disabled).toBe(false));
      await editInput(selector, "Changed request");
      await act(async () => lockButton().click());
      if (proofBound) {
        await vi.waitFor(() => {
          expect(document.querySelector("#plan-route-stale-title")).not.toBeNull();
          expect(storedRoute()).toMatchObject({ routeStale: true, groundingProof: null, createOperationKey: null });
        });
        expect(creations()).toHaveLength(2);
      } else {
        await vi.waitFor(() => expect(creations()).toHaveLength(3));
        const changedKey = new Headers(creations()[2]![1]?.headers).get("idempotency-key");
        expect(JSON.parse(String(creations()[2]![1]?.body))).toMatchObject({
          [selector === "#plan-title" ? "title" : "creatorName"]: "Changed request",
        });
        expect(changedKey).not.toBe(firstKey);
        await vi.waitFor(() => expect(lockButton().disabled).toBe(false));
        await act(async () => lockButton().click());
        await vi.waitFor(() => expect(creations()).toHaveLength(4));
        expect(new Headers(creations()[3]![1]?.headers).get("idempotency-key")).toBe(changedKey);
      }
    },
  );

  it.each(["Plan with the usual lot", "Cheap round"])("freezes the %s title writer during Lock", async (label) => {
    pinClock();
    bindDeviceAccountOwner("private-test-account", localStorage, sessionStorage);
    setProviderIdentity("supabase", "private-test-account");
    onTestFinished(() => { setProviderIdentity("supabase", null); });
    rememberLastCrew(["Sam", "Alex"], "private-test-crew", "private-test-account");
    expect(acceptMapVenue({ cityId: "london", acceptedVenueId: "venue-new" }).accepted).toBe(true);
    writePlanIntakeDraft(skipRemainingPlanIntake(createPlanIntakeDraft()), localStorage, T0);
    fetchMock.mockImplementation(async () => Response.json([{ id: "venue-new", name: "New Pub" }]));
    await mountComposer();
    const originalTitle = "Our night";
    await editInput("#plan-title", originalTitle);
    const finish = pendingCreation(generatedProofFixture());
    await act(async () => { document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit(); });
    await vi.waitFor(() => expect(creations()).toHaveLength(1));
    const writer = button(label)!;
    expect(writer).toBeDefined();
    expect(writer.disabled).toBe(true);
    await act(async () => writer.click());
    expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe(originalTitle);
    expect(JSON.parse(String(creations()[0]![1]?.body)).title).toBe(originalTitle);
    await act(async () => finish(Response.json({ error: "Try again" }, { status: 503 })));
    await vi.waitFor(() => expect(writer.disabled).toBe(false));
    if (label === "Cheap round") {
      await act(async () => writer.click());
      expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe(originalTitle);
      await editInput("#plan-title", "");
    }
    await act(async () => writer.click());
    expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).not.toBe(originalTitle);
  });

  it("freezes acceptance release during Lock and allows it after failure", async () => {
    const { generated } = await generateAcceptedRouteForLock();
    const heldRecords = acceptanceRecords();
    const finish = pendingCreation(generated);
    const release = button("Release this pub")!;
    expect(release.disabled).toBe(false);

    await act(async () => {
      lockButton().click();
      release.click();
    });
    await vi.waitFor(() => expect(creations()).toHaveLength(1));
    expect(release.disabled).toBe(true);
    await act(async () => release.click());
    expect(document.querySelector("[aria-label='Accepted plan context']")?.textContent).toContain("New Pub");
    expect(displayedStops()).toEqual(["New Pub", "Pub B", "Pub C"]);
    expect(acceptanceRecords()).toEqual(heldRecords);
    expect(JSON.parse(String(creations()[0]![1]?.body))).toMatchObject({
      groundingProof: generated.groundingProof,
      anchor: { venueId: "venue-new", source: "map-search", outcome: "route" },
    });

    await act(async () => finish(Response.json({ error: "Try again" }, { status: 503 })));
    await vi.waitFor(() => expect(release.disabled).toBe(false));
    await act(async () => release.click());
    expect(document.querySelector("[aria-label='Accepted plan context']")).toBeNull();
    expect(storedRoute()).toMatchObject({ groundingProof: null, planAnchor: null });
    expect(displayedStops()).toEqual(["New Pub", "Pub B", "Pub C"]);
  });

  it("freezes stop edits, and the Lock creates the route on screen", async () => {
    const generated = await lockableRoute();
    const finish = pendingCreation(generated);
    await act(async () => lockButton().click());
    await vi.waitFor(() => expect(creations()).toHaveLength(1));

    const remove = document.querySelector<HTMLButtonElement>("[aria-label='Remove stop 2']")!;
    expect(remove.closest("fieldset")?.disabled).toBe(true);
    await act(async () => remove.click());
    await settle();
    expect(displayedStops()).toEqual(["Pub A", "Pub B", "Pub C"]);
    expect(storedRoute()).toMatchObject({ routeStale: false, createOperationKey: "proof-operation" });

    await act(async () => finish(created(generated.stops)));
    await settle();
    const sent = JSON.parse(String(creations()[0]![1]?.body));
    expect(sent.stops.map((stop: { venueId: string }) => stop.venueId)).toEqual(["venue-a", "venue-b", "venue-c"]);
  });

  it("refuses a new route while a Lock runs", async () => {
    const generated = await lockableRoute();
    const finish = pendingCreation(generated);
    fetchMock.mockClear();
    await act(async () => lockButton().click());
    await vi.waitFor(() => expect(creations()).toHaveLength(1));
    expect(button("Tune details")?.disabled).toBe(true);
    await act(async () => { document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit(); });
    expect(creations()).toHaveLength(1);
    expect(generations()).toHaveLength(0);
    await act(async () => finish(created(generated.stops)));
    await settle();
  });

  it.each([
    { status: 422, body: { error: "Include the accepted pub for this route.", code: "PLAN_ANCHOR_REQUIRED" } },
    { status: 409, body: { error: "That request key was already used for a different Plan.", code: "PLAN_IDEMPOTENCY_CONFLICT" } },
  ])("a $status Lock leaves a route to refresh, and the refreshed route locks with its own key", async ({ status, body }) => {
    const generated = await lockableRoute();
    fetchMock.mockImplementation(async (input) => (String(input) === "/api/plans"
      ? Response.json(body, { status })
      : Response.json(String(input).includes("/api/plans/generate") ? generated : [])));
    fetchMock.mockClear();
    await act(async () => lockButton().click());
    await vi.waitFor(() => {
      expect(document.querySelector("#plan-route-stale-title")).not.toBeNull();
      expect(storedRoute()).toMatchObject({ routeStale: true, groundingProof: null, createOperationKey: null });
    });
    await act(async () => { document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit(); });
    expect(creations()).toHaveLength(1);

    const fresh = { ...generated, operationKey: "fresh-operation", groundingProof: `${generated.groundingProof}.fresh` };
    fetchMock.mockImplementation(async (input) => (String(input) === "/api/plans"
      ? created(fresh.stops)
      : Response.json(String(input).includes("/api/plans/generate") ? fresh : [])));
    await act(async () => button("Regenerate route")!.click());
    await vi.waitFor(() => expect(document.querySelector("#plan-route-stale-title")).toBeNull());
    await act(async () => lockButton().click());
    await vi.waitFor(() => expect(creations()).toHaveLength(2));
    expect(new Headers(creations()[1]![1]?.headers).get("idempotency-key")).toBe("fresh-operation");
  });
});

// The accepted preview contract separates saved candidates from permission to lock.
// A later exact-time edit must preserve the candidates' date without a false warning.
it.each(["saved", "rejected", "discarded"] as const)(
  "reports stale preview persistence after an exact-time edit when route writes are %s",
  async (mode) => {
    const advance = pinClock();
    await generateProofRoute(3);
    await editInput("#plan-time", "2026-11-03T20:00");
    await openTune();
    advance(1000);
    await sortAgainFromTune();
    expect(lockButton().getAttribute("aria-disabled")).toBeNull();
    const accepted = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
    expect(accepted).toMatchObject({
      savedAt: "2026-11-03T12:00:01.000Z", routeStale: false,
      groundingProof: generatedProofFixture(3).groundingProof, createOperationKey: "proof-operation",
    });
    const local = localStorage;
    const keys = [PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY];
    if (mode === "rejected") rejectRouteWrites(keys);
    if (mode === "discarded") vi.stubGlobal("localStorage", {
      getItem: local.getItem.bind(local),
      setItem: (key: string, value: string) => { if (!keys.includes(key)) local.setItem(key, value); },
      removeItem: local.removeItem.bind(local), clear: local.clear.bind(local),
      key: local.key.bind(local), get length() { return local.length; },
    } satisfies Storage);
    advance(2000);
    await editInput("#plan-time", "2026-11-03T21:00");
    expect(lockButton().getAttribute("aria-disabled")).toBe("true");
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
      savedAt: "2026-11-03T12:00:02.000Z", draft: { startTime: "2026-11-03T21:00", routeReference: null },
    });
    expect(JSON.parse(sessionStorage.getItem(PLAN_DRAFT_KEY)!))
      .toMatchObject({ creatorName: "", startTime: "2026-11-03T21:00", routeReference: null });
    expect(JSON.parse(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)!).draft)
      .toMatchObject({ creatorName: "", startTime: "2026-11-03T21:00", routeReference: null });
    expect(readPlanIntakeDraftWithMetadata()?.savedAt).toBe("2026-11-03T12:00:02.000Z");
    const preview = JSON.parse(local.getItem(PLAN_ROUTE_DRAFT_KEY)!);
    expect(preview).toEqual({ ...accepted, routeStale: mode === "saved" });
    const warning = "route details, checks and starting pub could not be saved";
    if (mode === "saved") expect.soft(document.body.textContent).not.toContain("could not be saved");
    else expect.soft(document.body.textContent).toContain(warning);
    await attemptRouteSave();
    advance(3000);
    await remountComposer();
    expect(document.body.textContent).toContain("Shown on the invite as @Captain");
    expect(document.querySelector<HTMLInputElement>("#plan-time")?.value).toBe("2026-11-03T21:00");
    expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent))
      .toEqual(["Pub A", "Pub B", "Pub C"]);
    expect(lockButton().getAttribute("aria-disabled")).toBe("true");
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toBeNull();
    if (mode === "saved") {
      expect(document.body.textContent).not.toContain("could not be saved");
      expect(JSON.parse(local.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({
        savedAt: accepted.savedAt, routeStale: true, groundingProof: null, createOperationKey: null,
      });
    }
    await attemptRouteSave();
  },
);

it.each(["both", "session-only", "local-only", "intake-only", "neither"] as const)(
  "reports request persistence independently of its retained route: %s", async (available) => {
    const advance = pinClock();
    const generated = await generateProofRoute();
    const originalRoute = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
    const session = available === "local-only" || available === "intake-only" || available === "neither"
      ? blockStorageWrites("sessionStorage") : sessionStorage;
    const local = available === "session-only" || available === "neither" ? blockStorageWrites("localStorage")
      : available === "intake-only" ? rejectRouteWrites([PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]) : localStorage;
    advance(1000);
    await editInput("#plan-title", "Our next night");
    expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(originalRoute);
    if (available === "both" || available === "local-only" || available === "intake-only") {
      expect(readPlanIntakeDraftWithMetadata(local)).toMatchObject({
        savedAt: "2026-11-03T12:00:01.000Z",
        routeReference: { savedAt: "2026-11-03T12:00:00.000Z", operationKey: "proof-operation" },
      });
    }
    expect(readPlanDraftEnvelope(session)?.draft.title).toBe(available === "both" || available === "session-only" ? "Our next night" : "Tonight, sorted");
    if (available === "both" || available === "session-only") {
      expect(document.body.textContent).not.toContain("could not be saved");
    } else {
      expect(document.body.textContent).toContain("could not be saved");
    }
    advance(2000);
    await remountComposer();
    expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
    expect((await saveRoute()).groundingProof).toBe(generated.groundingProof);
  },
);

it.each([false, true])("does not attach a same-ID older route after a failed new route save, session blocked: %s", async (sessionBlocked) => {
  const advance = pinClock();
  await generateProofRoute();
  const oldRoute = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
  const local = rejectRouteWrites([PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]);
  if (sessionBlocked) blockStorageWrites("sessionStorage");
  advance(1000);
  await openTune();
  const replacement = {
    ...generatedProofFixture(), operationKey: "replacement-operation",
    inferredContext: { ...GENERATED.inferredContext, transportConstraints: ["walking"] },
  };
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(replacement), { status: 200, headers: { "content-type": "application/json" } }));
  await sortAgainFromTune();
  expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(oldRoute);
  expect(document.body.textContent).toContain("could not be saved");
  if (!sessionBlocked) expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toBeUndefined();
  advance(2000);
  await remountComposer();
  expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
  await editInput("#plan-time", START);
  expect(document.querySelector("#plan-lock-hint")?.textContent).toContain("Refresh the route");
  await attemptRouteSave();
});

it.each(["v1", "v2", "local-blocked"] as const)(
  "retains the complete session-only request across reloads: %s",
  async (format) => {
    const advance = pinClock();
    seedReadableBlankHostRequest();
    localStorage.clear();
    blockStorageWrites("localStorage");
    await mountComposer();
    advance(1000);
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent === "Make a plan")!.click());
    await settle();
    const saved = readPlanDraftEnvelope(sessionStorage)!;
    expect(saved.draft.requestIntake).toMatchObject({ answers: { stopCount: 3, groupSize: 6,
      area: "clapham", timeWindow: "evening", exactStartIso: "2026-11-03T19:00:00.000Z",
      budget: "value", budgetLimitPence: 3500, accessibilityNeeds: ["step-free"] } });
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBeNull();
    if (format === "v1") sessionStorage.removeItem(PLAN_DRAFT_V2_KEY);
    if (format !== "local-blocked") vi.unstubAllGlobals();
    vi.stubGlobal("fetch", fetchMock);
    for (const offset of [2000, 3000]) {
      advance(offset);
      await remountComposer();
      expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestIntake).toEqual(saved.draft.requestIntake);
      expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent)).toEqual(["Pub A"]);
    }
    const generationCount = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).length;
    expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("3");
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent === "Make a plan")!.click());
    await settle();
    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate"))).toHaveLength(generationCount + 1);
    expect(reconciledGenerationContext()).toMatchObject({ stopCount: 3, groupSize: 6,
      accessibility: ["step-free"], nightArea: "clapham", daypart: "evening",
      budget: "value", budgetLimitPence: 3500, zeroProof: false });
  },
);

it("assigns a new reference to a successful same-ID generation without redating unchanged copies", async () => {
  const advance = pinClock();
  await generateProofRoute();
  await openTune();
  advance(1000);
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ ...generatedProofFixture(), operationKey: "replacement-operation" }), { status: 200, headers: { "content-type": "application/json" } }));
  await sortAgainFromTune();
  const route = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
  const writerDate = JSON.parse(route!).savedAt;
  expect(Date.parse(writerDate)).toBeGreaterThan(T0);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toEqual({ savedAt: writerDate, operationKey: "replacement-operation" });
  advance(2000);
  await remountComposer();
  advance(3000);
  await remountComposer();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(route);
  expect((await saveRoute()).groundingProof).toBe(generatedProofFixture().groundingProof);
});
