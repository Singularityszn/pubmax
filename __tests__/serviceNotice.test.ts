import { afterEach, describe, expect, it, vi } from "vitest";

import type { CityId } from "@/lib/cities";
import { readServiceNotice, SERVICE_NOTICE_MAX_TEXT } from "@/lib/serviceNotice";

const NOW = new Date("2026-12-13T20:00:00Z");
const valid = { id: "pal-slow-1", text: "Pal is slow tonight. Prices still work.", tone: "warning", until: "2026-12-14T06:00:00Z" };
const json = (value: unknown) => JSON.stringify(value);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("readServiceNotice", () => {
  it.each<[string, string | undefined, CityId, unknown]>([
    ["unset", undefined, "london", null],
    ["valid", json(valid), "london", valid],
    ["valid info in every city", json({ ...valid, tone: "info" }), "glasgow", { ...valid, tone: "info" }],
    ["bad JSON", "{id:", "london", null],
    ["not an object", json([valid]), "london", null],
    ["missing id", json({ ...valid, id: "" }), "london", null],
    ["past until", json({ ...valid, until: "2026-12-13T19:59:59Z" }), "london", null],
    ["unparseable until", json({ ...valid, until: "tonight" }), "london", null],
    ["unknown tone", json({ ...valid, tone: "error" }), "london", null],
    ["text at the limit", json({ ...valid, text: "a".repeat(SERVICE_NOTICE_MAX_TEXT) }), "london", { ...valid, text: "a".repeat(SERVICE_NOTICE_MAX_TEXT) }],
    ["text too long", json({ ...valid, text: "a".repeat(SERVICE_NOTICE_MAX_TEXT + 1) }), "london", null],
    ["unknown city", json({ ...valid, city: "atlantis" }), "london", null],
    ["city scope matches", json({ ...valid, city: "manchester" }), "manchester", { ...valid, city: "manchester" }],
    ["city scope elsewhere", json({ ...valid, city: "manchester" }), "london", null],
  ])("%s", (_name, raw, city, expected) => {
    vi.stubEnv("NEXT_PUBLIC_PUBMAX_SERVICE_NOTICE", raw ?? "");
    expect(readServiceNotice(city, NOW)).toEqual(expected);
  });
});
