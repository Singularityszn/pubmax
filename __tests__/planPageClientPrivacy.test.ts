import { Children, isValidElement, type ReactNode } from "react";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/plan/PlanMemberNight", () => ({ default: () => null }));
vi.mock("@/components/plan/PlanInviteOpened", () => ({ default: () => null }));
vi.mock("@/components/plan/LastCrewInvite", () => ({ default: () => null }));
vi.mock("@/app/plan/[id]/PlanDetailTools", () => ({
  CompletedPlanNextLink: () => null,
  CompletedPlanUsualLot: () => null, PlanCard: () => null, PlanCrew: () => null, PlanInviteNextStep: () => null,
  PlanNightReceipt: () => null, PlanShortlistHost: () => null, PlanSummary: () => null, PlanVibe: () => null,
}));
import PlanMemberNight from "@/components/plan/PlanMemberNight";
import { renderToStaticMarkup } from "react-dom/server";
import PlanPage from "@/app/plan/[id]/page";
import type { PlanState } from "@/lib/plan";
import { planStore } from "@/lib/planStore";
import { assertPrivateResponses } from "../e2e/helpers/privacyResponse";

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("PUBMAX_E2E_KEYLESS", "1");
});

afterEach(() => vi.unstubAllEnvs());

it("the public Plan page withholds an accepted anchor from client inputs", async () => {
  const anchorId = "venue-private-preview-anchor";
  const anchorName = "Private Preview Anchor";
  const title = "Private host outing preview fixture";
  const created = await planStore().create({
    title,
    startTime: "2026-10-02T21:00:00.000Z",
    creatorName: "Preview host",
    stops: [
      { venueId: anchorId, venueName: anchorName },
      { venueId: "venue-private-preview-second", venueName: "Private Preview Second" },
    ],
  }, {
    anchor: { venueId: anchorId, source: "map-search", outcome: "route" },
  });
  expect(created.ok).toBe(true);
  if (!created.ok) throw new Error("Synthetic anchored Plan creation failed.");
  expect(created.plan.plan.anchorVenueId).toBe(anchorId);

  // Inspect the real page's input to its client boundary. This does not render
  // Next's HTML/Flight or run the client's capability-gated upgrade fetch.
  const tree = await PlanPage({
    params: Promise.resolve({ id: created.plan.plan.id }),
    searchParams: Promise.resolve({}),
  });
  const pending: ReactNode[] = [tree];
  let clientState: unknown;
  while (pending.length) {
    const node = pending.pop();
    if (!isValidElement<{ children?: ReactNode; initialState?: Omit<PlanState, "stops" | "crew"> }>(node)) continue;
    if (node.type === PlanMemberNight) {
      clientState = node.props;
      break;
    }
    pending.push(...Children.toArray(node.props.children));
  }
  expect(clientState, "Member night client input must exist for an unfinished Plan").toBeDefined();
  const clientInput = JSON.stringify(clientState);
  for (const privateValue of [anchorId, anchorName, title, created.memberToken, created.plan.plan.startTime, created.plan.plan.createdAt]) {
    expect(clientInput).not.toContain(privateValue);
  }
  const seen = new WeakSet<object>();
  const flightProps = JSON.stringify(tree, (key, value: unknown) => {
    if (key === "type" || key === "_owner") return undefined;
    if (value && typeof value === "object") {
      if (seen.has(value)) return undefined;
      seen.add(value);
    }
    return value;
  });
  expect(flightProps).not.toContain("2026-10-02");
  const html = renderToStaticMarkup(tree);
  expect(html).not.toContain("2026-10-02");
  // The public preview contract omits private fields, even when they are empty.
  mkdirSync(join(process.cwd(), "artifacts"), { recursive: true });
  const directory = mkdtempSync(join(process.cwd(), "artifacts/plan-client-privacy-"));
  try {
    await assertPrivateResponses(directory, [clientInput], [anchorId, anchorName, title, created.memberToken]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

it("the server head of a finished Plan never says how the night ended", async () => {
  const created = await planStore().create({
    title: "Finished night head fixture",
    startTime: "2026-10-02T21:00:00.000Z",
    creatorName: "Preview host",
    stops: [
      { venueId: "venue-head-first", venueName: "Head First" },
      { venueId: "venue-head-second", venueName: "Head Second" },
    ],
  });
  if (!created.ok) throw new Error("Synthetic Plan creation failed.");
  const id = created.plan.plan.id;
  const arrived = await planStore().addAction(id, created.memberToken, { type: "arrived", stopPosition: 1, idempotencyKey: "head-arrival" });
  expect(arrived.ok).toBe(true);
  const completed = await planStore().complete(id, created.memberToken, {
    expectedRouteRevision: 1,
    ending: "get_home",
    endingSelection: { kind: "get_home", optionId: "transport:nearest-station", evidenceSnapshot: { label: "Nearest station", confidence: "unknown" } },
  });
  expect(completed.ok).toBe(true);
  const html = renderToStaticMarkup(await PlanPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
  expect(html).toContain("That was the night");
  expect(html).not.toContain("headed home");
  expect(html).not.toContain("Open your Memories");
});
