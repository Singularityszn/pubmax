import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import type { AddProtocolAction } from "maplibre-gl";
import { afterEach, expect, it, vi } from "vitest";

import { openingStreetRequests } from "@/lib/openingStreetTiles";
import hashes from "@/lib/openingStreetTiles.json";

const ORIGINAL = "https://tiles.openfreemap.org/planet/20261220_080001_pt/12/2046/1361.pbf";
const file = (name: string) => readFileSync(`public/landing/map-opening/streets-12-${name}.pbf.gz`);

function setup() {
  let read!: AddProtocolAction;
  const rewrite = openingStreetRequests({ addProtocol: (_, action) => { read = action; } })!;
  const open = async () => {
    const request = await rewrite(ORIGINAL, "Tile" as never);
    return read({ url: request!.url }, new AbortController());
  };
  return { rewrite, open };
}

afterEach(() => vi.unstubAllGlobals());

it("names every opening tile by the bytes that ship", () => {
  for (const [name, hash] of Object.entries(hashes)) {
    expect(createHash("sha256").update(file(name)).digest("hex").slice(0, 12), name).toBe(hash);
  }
});

it("reads an opening tile from our own file and leaves every other request alone", async () => {
  const fetched = vi.fn(async () => new Response(new Uint8Array(file("2046-1361"))));
  vi.stubGlobal("fetch", fetched);
  const { rewrite, open } = setup();
  const { data } = await open();
  expect((data as ArrayBuffer).byteLength).toBeGreaterThan(file("2046-1361").length);
  expect(fetched.mock.calls).toHaveLength(1);
  expect(rewrite(ORIGINAL.replace("/12/", "/13/"), "Tile" as never)).toBeUndefined();
  expect(rewrite("https://tiles.openfreemap.org/styles/positron", "Style" as never)).toBeUndefined();
});

it("falls back to the original tile when our file cannot be read", async () => {
  const original = new Uint8Array([1, 2, 3]);
  const answers = [() => new Response(null, { status: 404 }), () => new Response("not gzip"), () => Promise.reject(new TypeError("offline"))];
  for (const answer of answers) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === ORIGINAL ? new Response(original) : answer()));
    const { data } = await setup().open();
    expect(new Uint8Array(data as ArrayBuffer)).toEqual(original);
  }
});
