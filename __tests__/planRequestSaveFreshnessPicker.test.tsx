// @vitest-environment jsdom

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { describe, expect, it, vi } from "vitest";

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
import { createPlanIntakeDraft, readPlanIntakeDraftWithMetadata, skipRemainingPlanIntake, writePlanIntakeDraft } from "@/lib/planIntake";
import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, readPlanDraftEnvelope } from "@/lib/planDraft";
import { PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY } from "@/lib/planRouteDraft";
import { acceptMapVenue } from "@/lib/mapAcceptance";
import { parsePlanGenerationIntake } from "@/lib/planGenerationIntake";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { registerPlanSaveSuite, T0, acceptanceRecords, attemptRouteSave, blockStorageWrites, editInput, editTuneControl, fetchMock, generateAcceptedRouteForLock, generateFromDescription, generateProofRoute, generateWithServerContext, generatedProofFixture, lockButton, mountComposer, openTune, pinClock, reconciledGenerationContext, rejectRouteWrites, remountComposer, saveRoute, seedReadableBlankHostRequest, sortAgainFromTune } from "./helpers/planRequestSaveHarness";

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
