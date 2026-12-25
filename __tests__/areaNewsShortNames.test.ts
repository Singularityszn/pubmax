// D11 (site audit, 13 Sep 2026): GET /api/area-news?area=bermondsey answered
// 400 "Unknown area." while soho and shoreditch answered 200. The Night Area is
// "bermondsey-london-bridge", and "bermondsey" was a display alias only, so the
// short name a reader or a caller would type named no row in the join table.
//
// The fix is a neighbourhood row, never a blanket 200: a slug that names no
// place still answers 400, so the refused / no-lane / empty three-way holds. The
// row only holds if the harvester can file a fact under it, so the join table
// and the harvest area list are fenced to agree.

import { describe, expect, it, vi } from "vitest";

import {
  areaLabel,
  areaNewsLaneCovers,
  isKnownAreaSlug,
  resolveAreaBorough,
  resolveAreaNightArea,
} from "@/lib/areaNews";

const loadAreaNews = vi.hoisted(() => vi.fn());

vi.mock("@/lib/areaNews.server", () => ({ loadAreaNews }));

describe("area news answers Bermondsey by its short name", () => {
  it("joins bermondsey to Southwark and its patch", () => {
    expect(isKnownAreaSlug("bermondsey")).toBe(true);
    expect(areaNewsLaneCovers("bermondsey")).toBe(true);
    expect(resolveAreaBorough("bermondsey")).toBe("southwark");
    expect(resolveAreaNightArea("bermondsey")).toBe("bermondsey-london-bridge");
    expect(areaLabel("bermondsey")).toBe("Bermondsey");
  });
});
