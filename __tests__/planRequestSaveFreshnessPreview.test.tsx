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
import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, readPlanDraftEnvelope } from "@/lib/planDraft";
import { PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY } from "@/lib/planRouteDraft";
import { readPlanningIntent, writePlanningIntent } from "@/lib/planningIntent";
import { registerPlanSaveSuite, T0, attemptRouteSave, blockStorageWrites, editInput, editTuneControl, fetchMock, generateProofRoute, generatedProofFixture, lockButton, mountComposer, openTune, pinClock, reconciledGenerationContext, rejectRouteWrites, remountComposer, saveRoute, sortAgainFromTune } from "./helpers/planRequestSaveHarness";

registerPlanSaveSuite(authSeedFixture);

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
