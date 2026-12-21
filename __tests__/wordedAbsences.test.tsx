// THREE PLACES THAT PRINTED AN ABSENCE OVER A FAILURE.
//
// PlanAstra, section 2.4: `/plan/[id]` said "This plan has closed" when the
// store could not be reached, `/near` said "We haven't mapped pubs in {area}
// yet" when the priced shard read failed, and a 4.5 MB photo passed a 5 MB
// browser gate to be refused by the platform's own 413, which the composer
// could only word as "Could not save that drop."
//
// Each is the same mistake: a fact about US, printed as a fact about the
// reader's plan, their area, or their photo. This file holds all three to the
// rule, because the rule is one rule.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The real plan store reads this stand-in database, so each test starts from what the database said.
const database = vi.hoisted(() => ({ answer: { data: null, error: null } as { data: null; error: { message: string } | null } }));
vi.mock("server-only", () => ({}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/lib/supabase", async (original) => {
  const query = { select: () => query, eq: () => query, is: () => query, maybeSingle: async () => database.answer };
  return {
    ...await original<typeof import("@/lib/supabase")>(),
    isSupabaseConfigured: () => true,
    requireSupabaseAdmin: () => ({ from: () => query }),
  };
});

import PlanPage, { generateMetadata as planMetadata } from "@/app/plan/[id]/page";
import PlanRecapPage from "@/app/plan/[id]/recap/page";
import { GET as readRecap } from "@/app/api/plans/[id]/recap/route";
import { NearMeReadUnavailable } from "@/components/nearme/NearMeEmptyAnswer";
import { photoRefusal } from "@/lib/pintDropReceipt";
import { UPLOAD_PHOTO_MAX_LABEL } from "@/lib/uploadBodyLimit";

const read = (file: string): string => readFileSync(join(process.cwd(), file), "utf8");
const id = "0b6d6f4e-3f6f-4d0a-9d2e-3c1f0d2a5b7c";
const props = { params: Promise.resolve({ id }), searchParams: Promise.resolve({}) };
const recapApi = () => readRecap(new Request(`https://pubmaxxing.com/api/plans/${id}/recap`), props);

describe("a plan we could not read has not closed", () => {
  it("says we could not read it, and tries the same address again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    database.answer = { data: null, error: { message: "connection reset" } };

    for (const [page, title, address] of [
      [PlanPage, "We could not load this plan", `/plan/${id}`],
      [PlanRecapPage, "We could not load this recap", `/plan/${id}/recap`],
    ] as const) {
      const markup = renderToStaticMarkup(await page(props));
      expect(markup).toContain(title);
      expect(markup).toContain(`<a href="${address}">Try again</a>`);
      // A failed read knows nothing about the plan, in either direction.
      expect(markup).not.toMatch(/closed|expired|still there/);
    }
    expect((await planMetadata(props)).title).toBe("Plan");

    const answer = await recapApi();
    expect(answer.status).toBe(503);
    expect(await answer.json()).toMatchObject({ code: "PLAN_STORE_UNAVAILABLE", retryable: true });
  });

  it("still answers not found when the database has no such plan", async () => {
    database.answer = { data: null, error: null };

    const notFound = { digest: "NEXT_HTTP_ERROR_FALLBACK;404" };
    await expect(PlanPage(props)).rejects.toMatchObject(notFound);
    await expect(PlanRecapPage(props)).rejects.toMatchObject(notFound);
    expect((await planMetadata(props)).title).toBe("Plan not found");
    expect((await recapApi()).status).toBe(404);
  });
});

describe("a shard read we could not run is not an unmapped area", () => {
  const near = read("components/nearme/NearMeNow.tsx");

  it("records the failure beside the empty list rather than instead of it", () => {
    expect(near).toContain('type SlimReadState = "unknown" | "ready" | "unavailable";');
    expect(near).toContain('setSlimRead("unavailable");');
    expect(near).toContain('setSlimRead("ready");');
  });

  it("asks the read before it words the absence", () => {
    // The coverage card carries "We haven't mapped pubs in {area} yet" plus a
    // form asking us to map it. Over a borough we have mapped for a year that
    // is a claim about the AREA made from a fact about us, so the failed-read
    // branch is tested FIRST and the coverage card can never stand over one.
    const branch = near.indexOf('{cards.length === 0 && slimRead === "unavailable" ? (');
    const coverage = near.indexOf('cards.length === 0 ? (', branch);
    expect(branch).toBeGreaterThan(-1);
    expect(coverage).toBeGreaterThan(branch);
  });

  it("says what happened and offers the one thing that helps", () => {
    const markup = renderToStaticMarkup(
      createElement(NearMeReadUnavailable, {
        areaLabel: "Clapham",
        onRetry: () => undefined,
      }),
    );
    expect(markup).toContain("could not read the pub list for Clapham");
    expect(markup).toContain("Try again");
    // docs/VOICE.md: never a closed door.
    expect(markup).not.toMatch(/check back later|try again later|please try again/i);
    // And never the coverage claim, which is what this replaces.
    expect(markup).not.toContain("mapped");
  });

  it("re-answers the ask the reader made rather than dropping them on idle", () => {
    expect(near).toContain('retryTargetRef.current = { kind: "patch"');
    expect(near).toContain('retryTargetRef.current = { kind: "borough"');
    expect(near).toContain("const retrySlim = useCallback(");
  });
});

describe("a photo the platform will refuse is refused here, by size, in the browser", () => {
  it("refuses a 4.5 MB phone photo with the supported upload size", () => {
    const file = new File([new Uint8Array(4_500_000)], "night.jpg", { type: "image/jpeg" });
    expect(photoRefusal(file)).toBe("Each photo must be under 4\u00a0MB.");
  });

  it("prints a figure a reader can act on", () => {
    expect(UPLOAD_PHOTO_MAX_LABEL).toBe("4\u00a0MB");
  });
});
