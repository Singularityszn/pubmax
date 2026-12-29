import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { paymentProfileLink, roundTransfers } from "@/lib/roundSettlement";
import { contributionTotal, suggestedShares } from "@/lib/eventContributions";
import { splitRoundTab } from "@/lib/splitRoundTab";

import {
  cleanNewRoundSpend,
  firstPartyPriceItems,
  readMoneyText,
} from "@/lib/rounds";

import { check } from "./invariants/history/support";

describe("cleanNewRoundSpend - money trust boundary", () => {
  const base = {
    payerHandle: "@Ken",
    recordedByHandle: "ale",
    venueId: "venue-1",
    venueName: "The Ship",
    clientRef: "spend-1",
  };

  it("keeps a plain total as integer pence", () => {
    expect(cleanNewRoundSpend({ ...base, totalGbp: "£26.80" })).toEqual({
      payerHandle: "ken",
      recordedByHandle: "ale",
      venueId: "venue-1",
      venueName: "The Ship",
      clientRef: "spend-1",
      totalPence: 2680,
      items: [],
    });
  });

  it("derives an itemised total from drink lines validated by the shared price rules", () => {
    expect(
      cleanNewRoundSpend({
        ...base,
        clientRef: "spend-2",
        totalGbp: "99.99",
        items: [
          { drinkName: "Guinness", drinkCategory: "beer", priceGbp: 6.2 },
          { drinkName: "Lime and soda", drinkCategory: "soft-drink", priceGbp: "2.40" },
        ],
      }),
    ).toEqual({
      payerHandle: "ken",
      recordedByHandle: "ale",
      venueId: "venue-1",
      venueName: "The Ship",
      clientRef: "spend-2",
      totalPence: 860,
      items: [
        { drinkName: "Guinness", drinkCategory: "beer", pricePence: 620, source: "round" },
        {
          drinkName: "Lime and soda",
          drinkCategory: "soft-drink",
          pricePence: 240,
          source: "round",
        },
      ],
    });
  });

  it("marks only an explicit demo line as lifted from a menu", () => {
    const clean = cleanNewRoundSpend({
      ...base,
      clientRef: "spend-3",
      items: [
        {
          drinkName: "House Malbec",
          drinkCategory: "wine",
          priceGbp: 7.5,
          priceSource: "demo",
        },
        { drinkName: "Guinness", drinkCategory: "beer", priceGbp: 6.2 },
        {
          drinkName: "Talisker 10",
          drinkCategory: "whisky",
          priceGbp: 5.8,
          priceSource: "made up",
        },
      ],
    });
    expect(clean?.items.map((item) => item.source)).toEqual([
      "demo",
      "round",
      "round",
    ]);
    // The caption and the write path ask this one function what was observed.
    expect(firstPartyPriceItems(clean!.items).map((item) => item.drinkName)).toEqual([
      "Guinness",
      "Talisker 10",
    ]);
  });

  it("rejects missing identities, venue details, or idempotency reference", () => {
    expect(cleanNewRoundSpend({ ...base, payerHandle: "", totalGbp: 20 })).toBeNull();
    expect(cleanNewRoundSpend({ ...base, payerHandle: "x0123456789abcdef0123", totalGbp: 20 })).toBeNull();
    expect(cleanNewRoundSpend({ ...base, recordedByHandle: "", totalGbp: 20 })).toBeNull();
    expect(cleanNewRoundSpend({ ...base, venueId: "", totalGbp: 20 })).toBeNull();
    expect(cleanNewRoundSpend({ ...base, venueName: "", totalGbp: 20 })).toBeNull();
    expect(cleanNewRoundSpend({ ...base, clientRef: "", totalGbp: 20 })).toBeNull();
  });

  it("rejects plain totals outside a real round envelope", () => {
    for (const totalGbp of [0, 0.99, -4, 1000.01, "not money"]) {
      expect(cleanNewRoundSpend({ ...base, totalGbp })).toBeNull();
    }
    expect(cleanNewRoundSpend({ ...base, totalGbp: 1 })).not.toBeNull();
    expect(cleanNewRoundSpend({ ...base, totalGbp: 1000 })).not.toBeNull();
  });

  it("reads a decimal comma but refuses a thousands comma", () => {
    expect(cleanNewRoundSpend({ ...base, totalGbp: "26,80" })?.totalPence).toBe(2680);
    for (const totalGbp of ["1,000", "£1,000", "1,000.00"]) {
      expect(cleanNewRoundSpend({ ...base, totalGbp })).toBeNull();
    }
    expect(readMoneyText("6,2")).toBe(6.2);
    expect(readMoneyText("£ 6.20")).toBe(6.2);
    for (const raw of ["1,000", "", "£", "six"]) {
      expect(readMoneyText(raw)).toBeNull();
    }
  });

  it("rejects malformed drink lines instead of falling back to the supplied total", () => {
    expect(
      cleanNewRoundSpend({
        ...base,
        totalGbp: 20,
        items: [{ drinkName: "Mystery", drinkCategory: "mead", priceGbp: 6 }],
      }),
    ).toBeNull();
    expect(
      cleanNewRoundSpend({
        ...base,
        totalGbp: 20,
        items: [{ drinkName: "", drinkCategory: "beer", priceGbp: 6 }],
      }),
    ).toBeNull();
    expect(
      cleanNewRoundSpend({
        ...base,
        totalGbp: 20,
        items: [{ drinkName: "Pint", drinkCategory: "beer", priceGbp: 31 }],
      }),
    ).toBeNull();
  });
});

describe("the group tab", () => {
  const first = "2026-01-01T18:00:00Z";
  const later = "2026-01-01T19:00:00Z";
  const members = [
    { handle: "fake_fox", joinedAt: first },
    { handle: "fake_owl", joinedAt: first },
    { handle: "fake_wren", joinedAt: later },
  ];
  const firstRound = { id: "test-1", payerHandle: "fake_fox", totalPence: 1235, recordedAt: first };
  const nextRound = { id: "test-2", payerHandle: "fake_owl", totalPence: 900, recordedAt: later };

  it("credits the buyer and splits only among people who had joined when the round was logged", () => {
    expect(splitRoundTab(members, [firstRound, nextRound])).toEqual({
      totalPence: 2135,
      people: [
        { handle: "fake_fox", paidPence: 1235, sharePence: 918, roundsBought: 1 },
        { handle: "fake_owl", paidPence: 900, sharePence: 917, roundsBought: 1 },
        { handle: "fake_wren", paidPence: 0, sharePence: 300, roundsBought: 0 },
      ],
    });
  });

  it("keeps a deleted member's share of rounds before they left and gives them none after", () => {
    const gone = "x0123456789abcdef0123";
    const group = [
      { handle: "ken", joinedAt: first },
      { handle: gone, joinedAt: first, departedAt: "2026-01-01T18:30:00Z" },
      { handle: "ale", joinedAt: first },
    ];
    const before = { id: "test-1", payerHandle: gone, totalPence: 1200, recordedAt: first };
    const after = { id: "test-2", payerHandle: "ken", totalPence: 3000, recordedAt: later };
    expect(splitRoundTab(group, [before])?.people.map(({ sharePence }) => sharePence)).toEqual([400, 400, 400]);
    expect(splitRoundTab(group, [before, after])?.people).toEqual([
      { handle: "ale", paidPence: 0, sharePence: 1900, roundsBought: 0 },
      { handle: "ken", paidPence: 3000, sharePence: 1900, roundsBought: 1 },
      { handle: gone, paidPence: 1200, sharePence: 400, roundsBought: 1 },
    ]);
  });

  it("round shares add up to the spend when people join and leave", async () => {
    const start = Date.parse(first);
    const at = (minutes: number) => new Date(start + minutes * 60_000).toISOString();
    const member = fc.record({ joined: fc.integer({ min: 0, max: 60 }), stay: fc.option(fc.integer({ min: 1, max: 240 }), { nil: null }) });
    const spend = fc.record({ minute: fc.integer({ min: 0, max: 300 }), payer: fc.nat(), pence: fc.integer({ min: 1, max: 20_000 }) });
    await check(fc.property(fc.array(member, { minLength: 1, maxLength: 6 }), fc.array(spend, { maxLength: 12 }), (people, turns) => {
      const roster = people.map((person, index) => ({
        handle: `p${index}`,
        joinedAt: at(person.joined),
        departedAt: person.stay === null ? null : at(person.joined + person.stay),
      }));
      const spends = turns.flatMap((turn, index) => {
        const present = people.flatMap((person, who) =>
          person.joined <= turn.minute && (person.stay === null || turn.minute < person.joined + person.stay) ? [who] : []);
        if (present.length === 0) return [];
        return [{ id: `s${index}`, payerHandle: `p${present[turn.payer % present.length]}`, recordedAt: at(turn.minute), totalPence: turn.pence }];
      });
      const tab = splitRoundTab(roster, spends);
      const total = spends.reduce((sum, turn) => sum + turn.totalPence, 0);
      expect(tab).not.toBeNull();
      expect(tab!.totalPence).toBe(total);
      expect(tab!.people.reduce((sum, person) => sum + person.sharePence, 0)).toBe(total);
      expect(tab!.people.reduce((sum, person) => sum + person.paidPence, 0)).toBe(total);
      for (const person of tab!.people) expect(Number.isInteger(person.sharePence) && person.sharePence >= 0).toBe(true);
    }));
  });

  it("shares exactly what was spent when the group shrinks after spare pennies", () => {
    const left = "2026-01-01T18:30:00Z";
    const group = [
      { handle: "ann", joinedAt: first },
      { handle: "bob", joinedAt: first },
      { handle: "x0123456789abcdef0123", joinedAt: first, departedAt: left },
      { handle: "x0123456789abcdef0124", joinedAt: first, departedAt: left },
    ];
    const tab = splitRoundTab(group, [
      { id: "test-1", payerHandle: "ann", totalPence: 2303, recordedAt: first },
      { id: "test-2", payerHandle: "bob", totalPence: 1200, recordedAt: later },
    ]);
    expect(tab?.totalPence).toBe(3503);
    expect(tab?.people.reduce((sum, { sharePence }) => sum + sharePence, 0)).toBe(3503);
  });
});

describe("settling a closed group tab", () => {
  it("matches each unpaid penny to one recipient when several people bought rounds", () => {
    const people = [
      { handle: "fake_fox", paidPence: 1499, sharePence: 1000 },
      { handle: "fake_owl", paidPence: 500, sharePence: 1000 },
      { handle: "fake_wren", paidPence: 2001, sharePence: 1000 },
      { handle: "fake_yak", paidPence: 0, sharePence: 1000 },
      { handle: "fake_cat", paidPence: 1000, sharePence: 1000 },
    ];
    expect(roundTransfers(people)).toEqual({
      transfers: [
        { from: "fake_owl", to: "fake_fox", amountPence: 499 },
        { from: "fake_owl", to: "fake_wren", amountPence: 1 },
        { from: "fake_yak", to: "fake_wren", amountPence: 1000 },
      ],
      leftOut: false,
    });
    expect(roundTransfers(people.map(p => ({ ...p, paidPence: p.sharePence })))).toEqual({ transfers: [], leftOut: false });
  });

  it("settles only between live members and says when a deleted account's balance is left out", () => {
    const gone = "x0123456789abcdef0123";
    expect(roundTransfers([
      { handle: "ale", paidPence: 0, sharePence: 1900 },
      { handle: "ken", paidPence: 3000, sharePence: 1900 },
      { handle: gone, paidPence: 1200, sharePence: 400 },
    ])).toEqual({ transfers: [{ from: "ale", to: "ken", amountPence: 1100 }], leftOut: true });
    expect(roundTransfers([
      { handle: gone, paidPence: 0, sharePence: 800 },
      { handle: "ken", paidPence: 800, sharePence: 0 },
    ])).toEqual({ transfers: [], leftOut: true });
  });

  it("accepts personal payment profiles and refuses preset amounts or other destinations", () => {
    expect(paymentProfileLink(" https://monzo.me/fakefox/ ")).toBe("https://monzo.me/fakefox");
    expect(paymentProfileLink("https://revolut.me/fake.owl")).toBe("https://revolut.me/fake.owl");
    for (const link of [
      "http://monzo.me/fake", "https://monzo.me.example/fake", "https://monzo.me@other.example/fake",
      "https://revolut.me/fake/500", "https://monzo.me/fake?amount=100", "https://revolut.me/..",
      "https://monzo.me/", "https://revolut.me/fake#other",
    ]) expect(paymentProfileLink(link)).toBeNull();
  });
});

describe("optional event contributions", () => {
  const target = { eventId: "walk", targetPence: 1000 };
  const receipt = { eventId: "walk", id: "r1", amountPence: 334, state: "confirmed" as const };

  it("allocates the spare penny once without creating a round", () => {
    expect(suggestedShares(target, ["a", "b", "c", "a"])).toEqual([
      { id: "a", pence: 334 }, { id: "b", pence: 333 }, { id: "c", pence: 333 },
    ]);
    expect(suggestedShares(target, [])).toEqual([]);
  });

  it("ignores pledges, clicks, unverified reports and duplicate receipts", () => {
    const rows = ["pledged", "opened", "reported"] as const;
    for (const state of rows) {
      expect(contributionTotal(target, [{ ...receipt, state }])?.remainingPence).toBe(1000);
    }
    expect(contributionTotal(target, [receipt, receipt, { ...receipt, eventId: "other" }])).toEqual({
      confirmedPence: 334, remainingPence: 666, excessPence: 0,
    });
    expect(contributionTotal(target, [receipt, { ...receipt, amountPence: 300 }])).toBeNull();
    expect(contributionTotal(target, [{ ...receipt, amountPence: 0.9 }])).toBeNull();
    expect(contributionTotal(target, [{ ...receipt, amountPence: 1001 }])?.excessPence).toBe(1);
  });
});
