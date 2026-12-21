// @vitest-environment jsdom

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { expect, it, vi } from "vitest";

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
import { startNewRequest } from "./helpers/planRequestQuestion";
import { createPlanIntakeDraft, PLAN_INTAKE_STORAGE_KEY, readPlanIntakeDraftWithMetadata, skipRemainingPlanIntake, writePlanIntakeDraft } from "@/lib/planIntake";
import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { rememberPlanHostName } from "@/lib/planHostName";
import { PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY, reconcilePlanRouteDrafts } from "@/lib/planRouteDraft";
import { transferGeneratedRouteToDraft } from "@/lib/mapRouteTransfer";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { readPlanningIntent, writePlanningIntent } from "@/lib/planningIntent";
import { clearPersistedPlanDrafts } from "@/lib/planComposerHandoff";
import { registerPlanSaveSuite, GENERATED, START, T0, attemptRouteSave, blockStorageWrites, editInput, editTuneControl, expectNoRouteSave, fetchMock, generateFromDescription, generateProofRoute, generatedProofFixture, lockButton, mountComposer, openTune, pinClock, reconciledGenerationContext, rejectRouteWrites, remountComposer, saveRoute, sortAgainFromTune } from "./helpers/planRequestSaveHarness";

registerPlanSaveSuite(authSeedFixture);

it.each([false, true])("keeps six requested stops through untouched reloads with a saved anchor: %s", async (anchored) => {
  const advance = pinClock();
  const intake = skipRemainingPlanIntake(createPlanIntakeDraft());
  expect(writePlanIntakeDraft({ ...intake, answers: { ...intake.answers, stopCount: 6 } }, localStorage, T0)).toBe(true);
  const request = {
    title: "Night", creatorName: "Captain", startTime: START, conciergeQuery: "Clapham tonight",
    requestedStopCount: 6, stops: [{ key: 1, venueId: "venue-a", venueName: "Pub A" }],
    ...(anchored ? { acceptedAnchor: {
      venueId: "venue-a", source: "near", cityId: "london", acceptedArea: null, startsAt: null,
      expiresAt: new Date(T0 + 60_000).toISOString(),
    } } : {}),
  };
  const sessionBytes = JSON.stringify(request);
  sessionStorage.setItem(PLAN_DRAFT_KEY, sessionBytes);
  const intakeBytes = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({ legacy: true, savedAt: null });
  expect(readPlanningIntent({ storage: sessionStorage })).toBeNull();
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers.stopCount).toBe(6);

  advance(1000);
  await mountComposer();
  for (const offset of [2000, 3000]) {
    if (!document.querySelector("#plan-context-stops")) await openTune();
    expect.soft(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("6");
    expect.soft(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
    expect.soft(Boolean(document.querySelector("[aria-label='Accepted plan context']"))).toBe(anchored);
    expect.soft(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBeNull();
    expect.soft(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBeNull();
    expect.soft(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intakeBytes);
    expect.soft(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(sessionBytes);
    expect.soft(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBeNull();
    advance(offset);
    await remountComposer();
  }

  await editInput("#plan-title", "Our next night");
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    legacy: false,
    savedAt: "2026-11-03T12:00:03.000Z",
    draft: { title: "Our next night", requestedStopCount: 6 },
  });
});

it.each([
  { acceptedOffset: 1000, intakeOffset: 0 },
  { acceptedOffset: 0, intakeOffset: 1000 },
])("preserves acceptance and intake dates ($acceptedOffset / $intakeOffset) until a real edit", async ({
  acceptedOffset, intakeOffset,
}) => {
  const advance = pinClock();
  const generated = {
    ...generatedProofFixture(), grounded: true, outcome: "anchor-only",
    anchored: true, anchorVenueId: "venue-a", anchorSource: "near",
  };
  fetchMock.mockImplementation(async (input) => Response.json(String(input).includes("/api/plans/generate")
    ? generated : [{ id: "venue-a", name: "Pub A" }]));
  const intake = skipRemainingPlanIntake(createPlanIntakeDraft());
  expect(writePlanIntakeDraft({ ...intake, answers: { ...intake.answers, stopCount: 6 } },
    localStorage, T0 + intakeOffset)).toBe(true);
  const initialIntakeBytes = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);
  advance(acceptedOffset);
  const accepted = writePlanningIntent({
    source: "near", cityId: "london", acceptedVenueId: "venue-a", acceptedArea: null, startsAt: null,
    displayEvidence: { kind: "directory", observedAt: null },
  }, { storage: sessionStorage, now: T0 + acceptedOffset });
  expect(accepted).not.toBeNull();

  advance(2000);
  await mountComposer();
  expect(readPlanningIntent({ storage: sessionStorage })).toEqual(accepted);
  expect(document.querySelector("[aria-label='Accepted plan context']")?.textContent).toContain("Pub A");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.acceptedAnchor)
    .toMatchObject({ venueId: "venue-a", source: "near", cityId: "london" });
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    savedAt: "2026-11-03T12:00:01.000Z", draft: { requestedStopCount: 6 },
  });
  expect(readPlanIntakeDraftWithMetadata(localStorage)).toMatchObject({
    savedAt: new Date(T0 + intakeOffset).toISOString(),
    expiresAt: new Date(T0 + intakeOffset + 24 * 60 * 60 * 1000).toISOString(),
    draft: { answers: { stopCount: 6 } },
  });
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(initialIntakeBytes);
  const sessionV1 = sessionStorage.getItem(PLAN_DRAFT_KEY);
  const sessionV2 = sessionStorage.getItem(PLAN_DRAFT_V2_KEY);
  const intakeBytes = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBeNull();

  advance(3000);
  await remountComposer();
  expect(readPlanningIntent({ storage: sessionStorage })).toEqual(accepted);
  expect(document.querySelector("[aria-label='Accepted plan context']")?.textContent).toContain("Pub A");
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("6");
  expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(sessionV1);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(sessionV2);
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intakeBytes);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBeNull();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBeNull();

  advance(4000);
  const query = "One pub in Clapham tonight";
  await editInput("#plan-concierge-query", query);
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    savedAt: "2026-11-03T12:00:04.000Z", draft: { conciergeQuery: query },
  });
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.savedAt).toBe("2026-11-03T12:00:04.000Z");
  const makePlan = [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find((button) => button.textContent === "Make a plan")!;
  await act(async () => { makePlan.click(); });
  await settle();
  const posts = fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans/generate");
  expect(posts).toHaveLength(1);
  expect(JSON.parse(String(posts[0]?.[1]?.body))).toMatchObject({
    query, cityId: "london", anchor: { venueId: "venue-a", source: "near" },
  });
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toEqual({
    savedAt: "2026-11-03T12:00:04.000Z", operationKey: generated.operationKey,
  });
  expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({
    savedAt: "2026-11-03T12:00:04.000Z", groundingProof: generated.groundingProof, routeStale: false,
  });
});

it.each(["expired", "invalid", "read refused"] as const)(
  "persists a fresh acceptance without writing shared storage when intake is %s",
  async (condition) => {
    const advance = pinClock();
    const local = localStorage;
    const completed = skipRemainingPlanIntake(createPlanIntakeDraft());
    const originalIntake = { ...completed, answers: { ...completed.answers, stopCount: 6 as const } };
    if (condition === "invalid") local.setItem(PLAN_INTAKE_STORAGE_KEY, "invalid");
    else expect(writePlanIntakeDraft(originalIntake, local,
      condition === "expired" ? T0 - 24 * 60 * 60 * 1000 : T0)).toBe(true);
    const originalBytes = local.getItem(PLAN_INTAKE_STORAGE_KEY);
    const writes: string[] = [];
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => {
        if (condition === "read refused" && key === PLAN_INTAKE_STORAGE_KEY) throw new Error("Storage read refused");
        return local.getItem(key);
      },
      setItem: (key: string, value: string) => { writes.push(key); local.setItem(key, value); },
      removeItem: local.removeItem.bind(local), clear: local.clear.bind(local),
      key: local.key.bind(local), get length() { return local.length; },
    } satisfies Storage);
    const accepted = writePlanningIntent({
      source: "near", cityId: "london", acceptedVenueId: "venue-a", acceptedArea: null, startsAt: null,
      displayEvidence: { kind: "directory", observedAt: null },
    }, { storage: sessionStorage, now: T0 });
    expect(accepted).not.toBeNull();
    fetchMock.mockImplementation(async () => Response.json([{ id: "venue-a", name: "Pub A" }]));
    advance(1000);
    await mountComposer();
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
      savedAt: accepted?.acceptedAt, draft: { acceptedAnchor: { venueId: "venue-a", expiresAt: accepted?.expiresAt } },
    });
    expect(document.querySelector("[aria-label='Accepted plan context']")?.textContent).toContain("Pub A");
    expect(writes).not.toContain(PLAN_INTAKE_STORAGE_KEY);
    expect(writes).not.toContain(PLAN_ROUTE_DRAFT_KEY);
    expect(writes).not.toContain(PLAN_ROUTE_DRAFT_V2_KEY);
    expect(local.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(originalBytes);
  },
);

it("keeps a newer shared intake when a held pub name arrives late", async () => {
  const advance = pinClock();
  const initial = skipRemainingPlanIntake(createPlanIntakeDraft());
  const six = { ...initial, answers: { ...initial.answers, stopCount: 6 as const } };
  expect(writePlanIntakeDraft(six, localStorage, T0)).toBe(true);
  expect(writePlanningIntent({
    source: "near", cityId: "london", acceptedVenueId: "venue-a", acceptedArea: null, startsAt: null,
    displayEvidence: { kind: "directory", observedAt: null },
  }, { storage: sessionStorage, now: T0 })).not.toBeNull();
  const venueIndex = Promise.withResolvers<Response>();
  fetchMock.mockImplementation(async () => venueIndex.promise);
  await mountComposer();
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes("venues_slim"))).toBe(true);
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("6");
  const initialSession = sessionStorage.getItem(PLAN_DRAFT_V2_KEY);
  expect(initialSession).not.toBeNull();

  advance(1000);
  const five = { ...initial, answers: { ...initial.answers, stopCount: 5 as const, stopCountSource: "picker" as const } };
  expect(writePlanIntakeDraft(five, localStorage, T0 + 1000)).toBe(true);
  const otherTab = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);
  advance(2000);
  await act(async () => { venueIndex.resolve(Response.json([{ id: "venue-a", name: "Pub A" }])); });
  await settle();
  expect(document.querySelector("[aria-label='Accepted plan context']")?.textContent).toContain("Pub A");
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(otherTab);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(initialSession);

  advance(3000);
  await editTuneControl("stops", "4");
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(otherTab);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(initialSession);
  expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
  await remountComposer();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("5");
});

it.each([
  { edit: "reorder", names: ["Pub A", "Pub C", "Pub B"] },
  { edit: "remove", names: ["Pub A", "Pub C"] },
] as const)("saves the ordered route after a middle-stop $edit", async ({ edit, names }) => {
  const advance = pinClock();
  const generated = await generateProofRoute(3);
  advance(1000);
  if (edit === "reorder") {
    const middle = [...document.querySelectorAll<HTMLElement>(".planStop__open")][1]!;
    await act(async () => {
      middle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true }));
    });
  } else {
    const remove = document.querySelector<HTMLButtonElement>("[aria-label='Remove stop 2']")!;
    await act(async () => { remove.click(); });
  }
  await settle();
  const displayedStops = () => [...document.querySelectorAll(".planStop__name")].map((node) => node.textContent);
  expect(displayedStops()).toEqual(names);
  const savedAt = "2026-11-03T12:00:01.000Z";
  const stored = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
  const reference = readPlanDraftEnvelope(sessionStorage)?.draft.routeReference;
  if (edit === "reorder") {
    expect(stored).toMatchObject({
      savedAt, routeStale: false, groundingProof: generated.groundingProof, createOperationKey: generated.operationKey,
    });
    expect(reference).toEqual({ savedAt, operationKey: generated.operationKey });
    expect(lockButton().getAttribute("aria-disabled")).toBeNull();
  } else {
    expect(stored).toMatchObject({ savedAt, routeStale: true, groundingProof: null, createOperationKey: null });
    expect(reference).toBeNull();
    expect(lockButton().getAttribute("aria-disabled")).toBe("true");
  }
  expect(document.body.textContent).not.toContain("could not be saved");
  advance(2000);
  await remountComposer();
  expect(displayedStops()).toEqual(names);
  expect(document.body.textContent).not.toContain("could not be saved");
  if (edit === "reorder") {
    expect(lockButton().getAttribute("aria-disabled")).toBeNull();
    expect(await saveRoute()).toMatchObject({
      groundingProof: generated.groundingProof,
      stops: [{ venueId: "venue-a" }, { venueId: "venue-c" }, { venueId: "venue-b" }],
    });
    const creation = fetchMock.mock.calls.find(([input]) => String(input) === "/api/plans");
    expect(new Headers(creation?.[1]?.headers).get("idempotency-key")).toBe(generated.operationKey);
  } else {
    expect(document.querySelector("#plan-lock-hint")?.textContent).toContain("Refresh the route");
    await attemptRouteSave();
  }
});

it.each(["cleared", "V2 read refused", "equal-time pair changed"] as const)(
  "does not copy a stale preview if its current local authority was %s",
  async (condition) => {
    const advance = pinClock();
    const local = localStorage;
    expect(transferGeneratedRouteToDraft(generatedProofFixture(), local, "plan-generated", T0)).toBe(true);
    const expected = {
      v1: local.getItem(PLAN_ROUTE_DRAFT_KEY),
      v2: local.getItem(PLAN_ROUTE_DRAFT_V2_KEY),
    };
    expect(writePlanDraftEnvelope({
      title: "Session night", creatorName: "Captain", startTime: START, conciergeQuery: "One pub in Clapham tonight",
      stops: [{ key: 1, venueId: "venue-b", venueName: "Pub B" }],
      requestedStopCount: 1, routeReference: null,
    }, "manual", sessionStorage, T0 + 1000)).toMatchObject({ v1: true, v2: true });
    let pairs = 0;
    let interrupted = false;
    const routeWrites: string[] = [];
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => {
        if (key === PLAN_ROUTE_DRAFT_KEY && ++pairs === 2) {
          if (condition === "cleared") {
            clearPersistedPlanDrafts({ routeDraft: local });
            interrupted = true;
          }
          if (condition === "equal-time pair changed") {
            interrupted = transferGeneratedRouteToDraft({
              ...generatedProofFixture(), operationKey: "equal-time-replacement",
              stops: [{ venueId: "venue-c", venueName: "Pub C" }],
            }, local, "plan-generated", T0 + 1000);
          }
          expected.v1 = local.getItem(PLAN_ROUTE_DRAFT_KEY);
          expected.v2 = local.getItem(PLAN_ROUTE_DRAFT_V2_KEY);
        }
        if (key === PLAN_ROUTE_DRAFT_V2_KEY && pairs === 2 && condition === "V2 read refused") {
          interrupted = true;
          throw new Error("Storage read refused");
        }
        return local.getItem(key);
      },
      setItem: (key: string, value: string) => {
        if (key === PLAN_ROUTE_DRAFT_KEY || key === PLAN_ROUTE_DRAFT_V2_KEY) routeWrites.push(key);
        local.setItem(key, value);
      },
      removeItem: local.removeItem.bind(local), clear: local.clear.bind(local),
      key: local.key.bind(local), get length() { return local.length; },
    } satisfies Storage);

    advance(2000);
    await mountComposer();
    expect(interrupted).toBe(true);
    expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub B");
    await vi.waitFor(() => expect(document.querySelector("#plan-route-stale-title")?.textContent).toBe("This route needs a refresh"));
    expect(routeWrites).toEqual([]);
    expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(expected.v1);
    expect(local.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(expected.v2);
    if (condition === "cleared") expect(expected).toEqual({ v1: null, v2: null });
    if (condition === "equal-time pair changed") {
      expect(reconcilePlanRouteDrafts(expected.v2, expected.v1, T0 + 2000)).toMatchObject({
        conflicting: false, ambiguous: false,
        envelope: { savedAt: "2026-11-03T12:00:01.000Z", value: { operationKey: "equal-time-replacement" } },
      });
    }

    await openTune();
    advance(3000);
    await sortAgainFromTune();
    if (condition === "V2 read refused") {
      expect(routeWrites).toContain(PLAN_ROUTE_DRAFT_KEY);
      expect(JSON.parse(local.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({
        savedAt: "2026-11-03T12:00:03.000Z", routeStale: false, groundingProof: GENERATED.groundingProof,
      });
    } else {
      expect(routeWrites).toEqual([]);
      expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(expected.v1);
      expect(local.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(expected.v2);
      expect(document.body.textContent).toContain("The saved planning request changed");
    }
  },
);

it("does not claim the stops survived when a newer valid route wins the next reload", async () => {
  const advance = pinClock();
  await generateProofRoute(3);
  const local = localStorage;
  const originalSession = [sessionStorage.getItem(PLAN_DRAFT_KEY), sessionStorage.getItem(PLAN_DRAFT_V2_KEY)];
  const competing = {
    ...generatedProofFixture(3), operationKey: "competing-operation",
    stops: [
      { venueId: "venue-d", venueName: "Pub D" },
      { venueId: "venue-e", venueName: "Pub E" },
      { venueId: "venue-f", venueName: "Pub F" },
    ],
  };
  let replacementWritten = false;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => {
      if (key === PLAN_ROUTE_DRAFT_KEY && !replacementWritten) {
        advance(2000);
        replacementWritten = transferGeneratedRouteToDraft(competing, local, "plan-generated", T0 + 2000);
      }
      return local.getItem(key);
    },
    setItem: local.setItem.bind(local), removeItem: local.removeItem.bind(local),
    clear: local.clear.bind(local), key: local.key.bind(local), get length() { return local.length; },
  } satisfies Storage);

  advance(1000);
  await editInput("#plan-title", "Our edited night");
  expect(replacementWritten).toBe(true);
  expect([sessionStorage.getItem(PLAN_DRAFT_KEY), sessionStorage.getItem(PLAN_DRAFT_V2_KEY)]).toEqual(originalSession);
  expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
  expect(document.body.textContent).not.toContain("Your stops were saved");
  const originalV1 = local.getItem(PLAN_ROUTE_DRAFT_KEY);
  const originalV2 = local.getItem(PLAN_ROUTE_DRAFT_V2_KEY);

  advance(3000);
  await remountComposer();
  expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent)).toEqual(["Pub D", "Pub E", "Pub F"]);
  expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(originalV1);
  expect(local.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(originalV2);
});

it.each([
  { format: "equal-time", sessionWins: false, sameStops: false },
  { format: "undated V1", sessionWins: false, sameStops: false },
  { format: "equal-time", sessionWins: true, sameStops: false },
  { format: "equal-time", sessionWins: true, sameStops: true },
])("respects $format local ambiguity with Session winner $sessionWins and same stops $sameStops", async ({
  format, sessionWins, sameStops,
}) => {
  const advance = pinClock();
  const generated = generatedProofFixture();
  expect(transferGeneratedRouteToDraft(generated, localStorage, "plan-generated", T0)).toBe(true);
  const originalV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)!;
  expect(transferGeneratedRouteToDraft({ ...generated, operationKey: "conflicting-operation" },
    localStorage, "plan-generated", T0)).toBe(true);
  localStorage.setItem(PLAN_ROUTE_DRAFT_V2_KEY, originalV2);
  if (format === "undated V1") {
    const v1 = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
    delete v1.savedAt;
    localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify(v1));
  }
  const originalV1 = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!;
  expect(reconcilePlanRouteDrafts(originalV2, originalV1, T0)).toMatchObject({ ambiguous: true, conflicting: true });
  expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();
  const selectedName = sessionWins && !sameStops ? "Pub B" : "Pub A";
  const selectedArea = sameStops ? "piccadilly-soho" : "clapham";
  if (sessionWins) {
    expect(writePlanDraftEnvelope({
      title: "Session night", creatorName: "Captain", startTime: START, conciergeQuery: "One pub in Clapham tonight",
      stops: [{ key: 1, venueId: sameStops ? "venue-a" : "venue-b", venueName: selectedName }],
      requestedStopCount: 1, routeReference: null, explicitNightContext: { nightArea: selectedArea, stopCount: 1 },
    }, "manual", sessionStorage, T0 + 1000)).toMatchObject({ v1: true, v2: true });
  }

  rememberPlanHostName(localStorage, "Captain");
  advance(2000);
  await mountComposer();
  expect(document.querySelector(".planStop__name")?.textContent).toBe(selectedName);
  await vi.waitFor(() => expect(document.querySelector("#plan-route-stale-title")?.textContent).toBe("This route needs a refresh"));
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(originalV2);
  if (sessionWins) {
    expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({
      savedAt: "2026-11-03T12:00:01.000Z", explicitNightContext: { nightArea: selectedArea, stopCount: 1 },
      nightContext: null, groundingProof: null, createOperationKey: null, routeStale: true,
    });
  } else expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(originalV1);
  advance(3000);
  await remountComposer();
  expect(document.querySelector(".planStop__name")?.textContent).toBe(selectedName);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(originalV2);
  if (!sessionWins) expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(originalV1);
  await attemptRouteSave();
  if (sameStops) {
    sessionStorage.clear();
    advance(4000);
    await remountComposer();
    expect(document.querySelector(".planStop__name")?.textContent).toBe(selectedName);
    await vi.waitFor(() => expect(document.querySelector("#plan-route-stale-title")?.textContent).toBe("This route needs a refresh"));
    await openTune();
    expect(document.querySelector<HTMLSelectElement>("#plan-context-area")?.value).toBe(selectedArea);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(originalV2);
  }
});

it("retains an undated local route with no request records through untouched reloads", async () => {
  const advance = pinClock();
  const generated = await generateProofRoute(3);
  const legacy = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
  delete legacy.savedAt;
  localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify(legacy));
  localStorage.removeItem(PLAN_ROUTE_DRAFT_V2_KEY);
  localStorage.removeItem(PLAN_INTAKE_STORAGE_KEY);
  sessionStorage.removeItem(PLAN_DRAFT_KEY);
  sessionStorage.removeItem(PLAN_DRAFT_V2_KEY);
  rememberPlanHostName(localStorage, "Captain");

  for (const offset of [1000, 2000]) {
    advance(offset);
    await remountComposer();
    expect.soft(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBeNull();
    expect.soft(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBeNull();
    expect.soft(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBeNull();
    const route = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
    expect.soft(route.savedAt).toBeUndefined();
    expect.soft(route).toMatchObject({
      groundingProof: generated.groundingProof, nightContext: { nightArea: "clapham", stopCount: 3 }, routeStale: false,
    });
    expect.soft(lockButton().getAttribute("aria-disabled")).toBeNull();
  }
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-area")?.value).toBe("clapham");
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await settle();
  expect(await saveRoute()).toMatchObject({ groundingProof: generated.groundingProof, context: { nightArea: "clapham", stopCount: 3 } });
});

it.each(["dated", "undated"] as const)("preserves a %s candidate date through repeated preview recovery", async (format) => {
  const advance = pinClock();
  await generateProofRoute();
  await openTune();
  advance(1000);
  await editTuneControl("time", "daytime");
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await settle();
  advance(2000);
  await editInput("#plan-title", "Our next night");
  const preview = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
  expect(typeof preview.savedAt).toBe("string");
  expect(Date.parse(preview.savedAt)).toBeLessThan(T0 + 3000);
  const expectedDate = format === "dated" ? preview.savedAt : undefined;
  if (format === "undated") {
    delete preview.savedAt;
    localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify(preview));
    localStorage.removeItem(PLAN_ROUTE_DRAFT_V2_KEY);
  }
  for (const offset of [3000, 4000]) {
    advance(offset);
    await remountComposer();
    expect.soft(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!).savedAt,
      "Recovery preserves the candidate writer date").toBe(expectedDate);
    expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toBeNull();
    await attemptRouteSave();
  }
});

it.each(["both", "v1", "v2"] as const)(
  "keeps the selected Session candidate date without borrowing route proof: %s",
  async (format) => {
    const advance = pinClock();
    await generateProofRoute();
    const draft = readPlanDraftEnvelope(sessionStorage)!.draft;
    expect(writePlanDraftEnvelope({ ...draft, routeReference: null,
      stops: [{ key: 1, venueId: "venue-b", venueName: "Pub B" }],
    }, "manual", sessionStorage, T0 + 1000)).toMatchObject({ v1: true, v2: true });
    if (format === "v1") sessionStorage.removeItem(PLAN_DRAFT_V2_KEY);
    if (format === "v2") sessionStorage.removeItem(PLAN_DRAFT_KEY);
    blockStorageWrites("sessionStorage");
    advance(2000);
    await remountComposer();
    const route = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
    // An undated or uncorroborated request cannot replace a dated route.
    expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent))
      .toEqual([format === "both" ? "Pub B" : "Pub A"]);
    expect(route.savedAt).toBe(format === "both" ? "2026-11-03T12:00:01.000Z" : "2026-11-03T12:00:00.000Z");
    if (format === "both") {
      expect(route).toMatchObject({ nightContext: null, routeNight: null, groundingProof: null,
        createOperationKey: null, planAnchor: null, routeRevision: null, routeStale: true });
      await attemptRouteSave();
    }
  },
);

it("blocks the old submit handler before the session Ask's deferred state update", async () => {
  pinClock();
  await generateProofRoute(3);
  const session = sessionStorage;
  session.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({ query: "One pub in Clapham tonight" }));
  let attempted = false;
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => {
      const value = session.getItem(key);
      if (key === ASK_PLAN_DRAFT_STORAGE_KEY && value) queueMicrotask(() => {
        attempted = true;
        document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit();
      });
      return value;
    },
    setItem: session.setItem.bind(session), removeItem: session.removeItem.bind(session),
    clear: session.clear.bind(session), key: session.key.bind(session), get length() { return session.length; },
  } satisfies Storage);
  await remountComposer();
  expect(attempted).toBe(true);
  expectNoRouteSave();
  expect(document.querySelector("#plan-lock-hint")?.textContent).toContain("Refresh the route");
});

it.each(["empty", "anchor-conflict", "failure", "unsupported"] as const)(
  "revokes the old route before the first automatic URL request ends with %s", async (outcome) => {
    const advance = pinClock();
    await generateProofRoute(3);
    advance(1000);
    const query = outcome === "unsupported" ? "One pub in Hackney tonight" : "One pub in Clapham tonight";
    window.history.replaceState({}, "", `/plan?query=${encodeURIComponent(query)}`);
    let attemptedDuringRequest = false;
    fetchMock.mockImplementation(async (input) => {
      if (!String(input).includes("/api/plans/generate")) return new Response("[]", { status: 200 });
      attemptedDuringRequest = true;
      document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit();
      return new Response(JSON.stringify(outcome === "anchor-conflict"
        ? { outcome: "anchor-conflict", message: "Keep this pub" } : { stops: [] }), { status: outcome === "failure" ? 503 : 200, headers: { "content-type": "application/json" } });
    });
    await remountComposer();
    await startNewRequest();
    expect(attemptedDuringRequest).toBe(outcome !== "unsupported");
    expect(document.querySelector(".planStop__name")).toBeNull();
    await attemptRouteSave();
    await act(async () => {
      [...document.querySelectorAll("button")].find((button) => button.textContent === "Restore previous plan")!.click();
    });
    await settle();
    expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
  },
);

it("retains the accepted pub while a fresh session Ask makes its route an unverified preview", async () => {
  const advance = pinClock();
  const generated = await generateProofRoute(3);
  expect(transferGeneratedRouteToDraft({ ...generated, outcome: "route", anchorVenueId: "venue-a", anchorSource: "map-search" }, localStorage, "plan-generated", T0)).toBe(true);
  const draft = readPlanDraftEnvelope(sessionStorage)!.draft;
  writePlanDraftEnvelope({ ...draft, acceptedAnchor: {
    venueId: "venue-a", source: "map-search", cityId: "london", acceptedArea: null, startsAt: null,
    expiresAt: new Date(T0 + 3_600_000).toISOString(),
  } }, "planning-intent", sessionStorage, T0);
  sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({ query: "One pub in Clapham tonight" }));
  advance(1000);
  await remountComposer();
  expect(document.body.textContent).toContain("Pub A");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.acceptedAnchor?.venueId).toBe("venue-a");
  expect(document.querySelector("#plan-lock-hint")?.textContent).toContain("Refresh the route");
  await attemptRouteSave();
  advance(2000);
  await remountComposer();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.acceptedAnchor?.venueId).toBe("venue-a");
  await attemptRouteSave();
});

it.each(["missing", "malformed", "expired"] as const)("keeps an older route as an unverified preview when correlation is %s", async (condition) => {
  const advance = pinClock();
  await generateProofRoute();
  advance(1000);
  await editInput("#plan-title", "Our next night");
  if (condition === "expired") {
    advance(3_600_001);
  } else {
    for (const key of ["pubmaxx:plan-draft:v1", "pubmax:plan-draft:v2"]) {
      const stored = JSON.parse(sessionStorage.getItem(key)!);
      const draft = stored.draft ?? stored;
      if (condition === "missing") delete draft.routeReference;
      else draft.routeReference = { savedAt: "yesterday", operationKey: "proof-operation" };
      sessionStorage.setItem(key, JSON.stringify(stored));
    }
    advance(2000);
  }
  await remountComposer();
  expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
  expect(document.querySelector("#plan-lock-hint")?.textContent).toContain("Refresh the route");
  await attemptRouteSave();
});

it.each([false, true])("cannot lock the older route when only a newer intake count survives, missing session: %s", async (missingSession) => {
  const advance = pinClock();
  const generated = generatedProofFixture(3);
  fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(String(input).includes("/api/plans/generate") ? generated : []), {status:200,headers:{"content-type":"application/json"}}));
  await generateFromDescription();
  blockStorageWrites("sessionStorage");
  rejectRouteWrites([PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]);
  await openTune();
  advance(1000);
  await editTuneControl("stops", "1");
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers).toMatchObject({stopCount:1,stopCountSource:"picker"});
  if (missingSession) {
    sessionStorage.removeItem("pubmaxx:plan-draft:v1");
    sessionStorage.removeItem("pubmax:plan-draft:v2");
  }
  advance(2000);
  await remountComposer();
  if (!document.querySelector<HTMLInputElement>("#plan-time")?.value) await editInput("#plan-time", START);
  await act(async () => document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit());
  expect(fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans")).toHaveLength(0);
  expect(document.querySelector("#plan-lock-hint")?.textContent).toContain("Refresh the route");
});

it.each([false, true])("retains the newest intake choices while its older route becomes a preview, session blocked: %s", async (sessionBlocked) => {
  const advance = pinClock();
  await generateProofRoute(3);
  if (sessionBlocked) blockStorageWrites("sessionStorage");
  rejectRouteWrites([PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]);
  await openTune();
  advance(1000);
  await editTuneControl("stops", "1");
  await editTuneControl("budget", "value");
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers).toMatchObject({stopCount:1,stopCountSource:"picker",budget:"value"});
  const savedAt = readPlanIntakeDraftWithMetadata(localStorage)?.savedAt;
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.routeReference).toBeNull();
  if (!sessionBlocked) expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toBeNull();
  advance(2000);
  await remountComposer();
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("1");
  expect(document.querySelector<HTMLSelectElement>("#plan-context-budget")?.value).toBe("value");
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.savedAt).toBe(savedAt);
  await sortAgainFromTune();
  expect(reconciledGenerationContext()).toMatchObject({stopCount:1,budget:"value"});
});

it("retains fresh Ask revocation through session-only reload", async () => {
  const advance = pinClock();
  blockStorageWrites("localStorage");
  await generateProofRoute();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBeNull();
  const query = "One pub in Clapham after work";
  sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({query}));
  advance(1000);
  await remountComposer();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.conciergeQuery).toBe(query);
  await act(async () => document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit());
  expect(fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans")).toHaveLength(0);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toBeNull();
  for (const elapsed of [2000, 3000]) {
    advance(elapsed);
    await remountComposer();
    await editInput("#plan-title", "Our next night");
    await attemptRouteSave();
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toBeNull();
  }
});
