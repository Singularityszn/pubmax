// @vitest-environment jsdom

// EVERY OUTSIDE SOURCE HAS ITS CREDIT, AND EVERY SURFACE THAT SHOWS ONE LINKS
// TO THEM ALL (owner decision, 16 Oct 2026).
//
// lib/dataCredits.ts is the one table /credits prints. A committed pack that
// declares a licence must belong to an entry by licence and publisher, so a
// source cannot ship its data without its credit; and the surfaces that print a
// source's credit carry the one link to /credits (DataCreditsLink).

import { describe, expect, it, vi } from "vitest";

// The shared top nav is a client component that needs the app router; these
// pages are read as server markup, so the nav renders nothing here.
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));

import sitemap from "@/app/sitemap";
import { creditForPack, DATA_CREDITS_PATH } from "@/lib/dataCredits";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("the credits table", () => {
  it("credits nobody for a pack whose licence or publisher it does not hold", () => {
    expect(creditForPack({ license: "ODbL 1.0", source: "Somebody Else" })).toBeNull();
    expect(creditForPack({ license: "All rights reserved", source: "OpenStreetMap" })).toBeNull();
    expect(creditForPack({ source: "OpenStreetMap" })).toBeNull();
  });
});

describe("/credits", () => {
  it("is in the sitemap", async () => {
    expect((await sitemap()).some((entry) => entry.url.endsWith(DATA_CREDITS_PATH))).toBe(true);
  });
});
