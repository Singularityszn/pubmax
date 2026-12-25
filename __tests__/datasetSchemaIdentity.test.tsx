import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { PintIndexSnapshot } from "@/lib/pintIndex";
import type { ArchivedPintIndexSnapshot } from "@/lib/pintIndexArchive";

const state = vi.hoisted(() => ({
  snapshot: null as unknown as PintIndexSnapshot,
  edition: null as unknown as ArchivedPintIndexSnapshot,
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-nonce": "dataset-request-nonce" }),
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/navigation")>(),
  useRouter: () => ({ replace: vi.fn() }),
}));

vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));

vi.mock("@/lib/pintIndexSnapshot.server", () => ({
  loadPublicPintIndexSnapshotOrThrow: async () => state.snapshot,
  loadPintIndexArchive: async () => [],
  loadArchivedPintIndexMonth: async () => state.edition,
}));

import SpoonsValuePage from "@/app/spoons-value/page";
import { siteJsonLd } from "@/lib/siteJsonLd";

function datasetFrom(html: string): Record<string, unknown> {
  const document = new JSDOM(html).window.document;
  const scripts = document.querySelectorAll('script[type="application/ld+json"]');
  expect(scripts).toHaveLength(1);
  expect(scripts[0]?.getAttribute("nonce")).toBe("dataset-request-nonce");
  return JSON.parse(scripts[0]?.textContent ?? "null");
}

describe("dataset organization identity", () => {
  it("links the Spoons publisher to PUBMAXX while retaining the independent creator", async () => {
    const dataset = datasetFrom(renderToStaticMarkup(await SpoonsValuePage({})));

    expect(dataset["@type"]).toBe("Dataset");
    expect(dataset.publisher).toEqual({ "@id": "https://pubmaxxing.com/#organization" });
    expect(dataset.creator).toEqual({ "@type": "Person", name: "Oliver Clegg" });
    expect(siteJsonLd.find((node) => node["@id"] === "https://pubmaxxing.com/#organization"))
      .toMatchObject({ "@type": "Organization", name: "PUBMAXX" });
  });
});
