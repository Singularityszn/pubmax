import { beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { palModelLook } from "@/lib/palLook";
import { DEFAULT_PAL_DRAFT } from "@/lib/pubPal";
import { __resetPubPalStore, createPubPalResult, updatePubPalResult } from "@/lib/pubPalStore";

beforeEach(() => __resetPubPalStore());

it("saves the look a person chose and nothing else they sent", async () => {
  const look = { coat: "ginger", eyes: "gold", hat: "crown", glasses: "round", neck: "scarf", drink: "red" };
  const created = await createPubPalResult("owner", {
    ...DEFAULT_PAL_DRAFT, name: "Miso", appearance: { ...DEFAULT_PAL_DRAFT.appearance, species: "fox", look },
  });
  expect(created).toMatchObject({ ok: true, value: { appearance: { species: "fox", look } } });

  const changed = await updatePubPalResult("owner", {
    appearance: { species: "cat", signalAffinity: "gin", material: "lead", look: { ...look, hat: "sombrero", script: "x" } },
  });
  expect(changed).toMatchObject({ ok: true, value: { appearance: { species: "fox", signalAffinity: "gin", material: "hologram" } } });
  expect(changed.ok && changed.value.appearance.look).toEqual({ ...look, hat: "none" });

  const muted = await updatePubPalResult("owner", { muted: true });
  expect(muted.ok && muted.value.appearance.look).toEqual({ ...look, hat: "none" });
});

it("keeps the accessory a Pal wore before it could be dressed", () => {
  expect(palModelLook({ ...DEFAULT_PAL_DRAFT.appearance, accessory: "monocle" })).toMatchObject({ glasses: "monocle", coat: "original" });
});
