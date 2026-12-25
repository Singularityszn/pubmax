import { describe, expect, it } from "vitest";

import {
  PAL_SESSION_RECENT_TURNS,
  PAL_SESSION_SUMMARY_BYTE_LIMIT,
  palSessionSummaryTurn,
  windowPalSessionTurns,
} from "@/lib/palSessionSummary";
import { refineRoutedAskQuery } from "@/lib/ask/router";
import { resolvePalLocality } from "@/lib/palLocality";
import type { PubPalFenceTurn } from "@/lib/pubPalLlmFence";

const ask = (content: string): PubPalFenceTurn => ({ role: "user", content });

function expectWithinByteCap(turn: string | undefined) {
  expect(turn).toBeDefined();
  const bytes = new TextEncoder().encode(turn as string);
  expect(bytes.length).toBeLessThanOrEqual(PAL_SESSION_SUMMARY_BYTE_LIMIT);
  expect(new TextDecoder().decode(bytes)).toBe(turn);
}

describe("Pal rolling session summary", () => {
  it.each([
    ["near Bank", "Bank", null],
    ["near Westminster", "Westminster", null],
    ["in Westminster", "Westminster", { kind: "borough", name: "Westminster" }],
    ["in Soho", "Soho", { kind: "night-patch", id: "soho" }],
  ])("retains %s through mixed follow-ups after window eviction", (place, label, area) => {
    let session = { summary: "", turns: [] as PubPalFenceTurn[] };
    for (const query of [
      `Pubs ${place}`, "cheaper", "somewhere quiet", "somewhere cosy", "somewhere lively",
      "in the same area", "Same area, under £6 a pint",
    ]) {
      const users = session.turns.filter((turn) => turn.role === "user").map((turn) => turn.content);
      const routed = refineRoutedAskQuery(query, users.at(-1), users);
      expect(resolvePalLocality(routed, null)).toMatchObject({ label, area, grounded: true });
      session = windowPalSessionTurns(session.summary, [
        ...session.turns, ask(query), { role: "assistant", content: "Listed choices." },
      ]);
      expect(session.turns.length).toBeLessThanOrEqual(PAL_SESSION_RECENT_TURNS);
    }
    for (const query of ["Pubs in Camden", "cheaper", "somewhere quiet", "somewhere cosy", "somewhere lively"]) {
      session = windowPalSessionTurns(session.summary, [
        ...session.turns, ask(query), { role: "assistant", content: "Listed choices." },
      ]);
      expect(resolvePalLocality(session.turns.at(-2)!.content, null)).toMatchObject({ label: "Camden", grounded: true });
    }
  });

  it("rolls only the person's own lines, never a Pal reply", () => {
    const turns: PubPalFenceTurn[] = [
      ask("a pub for six"),
      { role: "assistant", content: "The Crown has a £3 pint." },
      ...Array.from({ length: PAL_SESSION_RECENT_TURNS }, (_, index) => ask(`recent ${index}`)),
    ];
    const session = windowPalSessionTurns("quiet   pubs\tin Soho", turns);
    expect(palSessionSummaryTurn(session.summary)).toEqual([
      "My earlier asks, not facts about any pub: quiet pubs in Soho; a pub for six",
    ]);
    expect(session.turns).toHaveLength(PAL_SESSION_RECENT_TURNS);
    expect(session.summary).not.toContain("£3");
  });

  it("keeps the emitted summary turn within its byte cap over a long chat, dropping the oldest asks first", () => {
    let session = { summary: "", turns: [] as PubPalFenceTurn[] };
    for (let index = 0; index < 200; index += 1) {
      session = windowPalSessionTurns(session.summary, [
        ...session.turns,
        ask(`ask number ${index} about a quiet pub with a garden near the river`),
      ]);
      const [turn] = palSessionSummaryTurn(session.summary);
      if (turn) expectWithinByteCap(turn);
    }
    expect(session.summary).not.toContain("ask number 0 ");
    expect(session.summary).toContain(`ask number ${199 - PAL_SESSION_RECENT_TURNS} `);
  });
});
