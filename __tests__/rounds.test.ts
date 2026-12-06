import { describe, expect, it } from "vitest";
import { paymentProfileLink, roundTransfers } from "@/lib/roundSettlement";
import { splitRoundTab } from "@/lib/splitRoundTab";

import {
  ROUND_CODE_ALPHABET,
  ROUND_CODE_LENGTH,
  cleanNewRoundSpend,
  cleanNewRound,
  cleanNewStop,
  firstPartyPriceItems,
  generateRoundCode,
  isValidRoundCode,
  normalizeRoundCode,
  readMoneyText,
  roundTurn,
  type RoundMemberDTO,
  type RoundSpendDTO,
} from "@/lib/rounds";

describe("generateRoundCode — shape + alphabet", () => {
  const CHARSET = new Set(ROUND_CODE_ALPHABET.split(""));

  it("produces a code of the canonical length from the allowed alphabet", () => {
    for (let i = 0; i < 200; i += 1) {
      const code = generateRoundCode();
      expect(code).toHaveLength(ROUND_CODE_LENGTH);
      for (const ch of code) expect(CHARSET.has(ch)).toBe(true);
    }
  });

  it("uses an unambiguous alphabet — no vowels, no O/0/I/1/L", () => {
    for (const banned of ["A", "E", "I", "O", "U", "0", "1", "L"]) {
      expect(ROUND_CODE_ALPHABET).not.toContain(banned);
    }
  });

  it("does not always return the same code (is actually random)", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i += 1) seen.add(generateRoundCode());
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe("normalizeRoundCode / isValidRoundCode — trust boundary", () => {
  it("uppercases + strips non-alphabet characters", () => {
    expect(normalizeRoundCode(" jxkq7m ")).toBe("JXKQ7M");
    expect(normalizeRoundCode("jxkq-7m")).toBe("JXKQ7M");
  });

  it("caps to the canonical length", () => {
    expect(normalizeRoundCode("JXKQ7MEXTRA")).toHaveLength(ROUND_CODE_LENGTH);
  });

  it("rejects non-strings and short codes", () => {
    expect(isValidRoundCode(null)).toBe(false);
    expect(isValidRoundCode(undefined)).toBe(false);
    expect(isValidRoundCode("")).toBe(false);
    expect(isValidRoundCode("ABC")).toBe(false);
  });

  it("a generated code is always valid", () => {
    for (let i = 0; i < 50; i += 1) expect(isValidRoundCode(generateRoundCode())).toBe(true);
  });
});

describe("cleanNewRound — validation", () => {
  it("requires a creator handle", () => {
    expect(cleanNewRound({ title: "Big night", createdByHandle: "" })).toBeNull();
    expect(cleanNewRound({ title: "Big night" })).toBeNull();
  });

  it("normalises the handle and defaults a blank title", () => {
    const round = cleanNewRound({ title: "   ", createdByHandle: " @Ken " });
    expect(round).not.toBeNull();
    expect(round!.createdByHandle).toBe("ken");
    expect(round!.title).toBe("Tonight's Round");
  });

  it("cleans a title (strips angle brackets)", () => {
    const round = cleanNewRound({ title: "Ken's <b>crawl</b>", createdByHandle: "ken" });
    expect(round!.title).toBe("Ken's bcrawl/b");
  });
});

describe("cleanNewStop — validation", () => {
  it("requires venue id, venue name, and adder handle", () => {
    expect(cleanNewStop({ venueName: "The Ship", addedByHandle: "ken" })).toBeNull();
    expect(cleanNewStop({ venueId: "venue-1", addedByHandle: "ken" })).toBeNull();
    expect(cleanNewStop({ venueId: "venue-1", venueName: "The Ship" })).toBeNull();
  });

  it("accepts a valid stop and normalises the handle", () => {
    const stop = cleanNewStop({ venueId: "venue-1", venueName: "The Ship", addedByHandle: "@Ken" });
    expect(stop).toEqual({ venueId: "venue-1", venueName: "The Ship", addedByHandle: "ken" });
  });

  it("carries an optional drop_ref (the builds-itself seam)", () => {
    const stop = cleanNewStop({
      venueId: "venue-1",
      venueName: "The Ship",
      addedByHandle: "ken",
      dropRef: "drop-42",
    });
    expect(stop!.dropRef).toBe("drop-42");
  });
});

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

  it("caps itemisation at twenty drinks", () => {
    const items = Array.from({ length: 21 }, (_, index) => ({
      drinkName: `Drink ${index + 1}`,
      drinkCategory: "beer",
      priceGbp: 5,
    }));
    expect(cleanNewRoundSpend({ ...base, items })).toBeNull();
  });
});

describe("roundTurn - buying rotation", () => {
  const members: RoundMemberDTO[] = [
    { handle: "ken", joinedAt: "2026-07-27T18:00:00.000Z" },
    { handle: "ale", joinedAt: "2026-07-27T18:05:00.000Z" },
    { handle: "jo", joinedAt: "2026-07-27T18:10:00.000Z" },
  ];
  const spend = (payerHandle: string, recordedAt: string): RoundSpendDTO => ({
    id: `spend-${recordedAt}`,
    clientRef: `ref-${recordedAt}`,
    payerHandle,
    recordedByHandle: payerHandle,
    venueId: "venue-1",
    venueName: "The Ship",
    totalPence: 2000,
    items: [],
    recordedAt,
  });

  it("starts with the first member when nobody has bought yet", () => {
    expect(roundTurn(members, [])).toEqual({
      currentHandle: "ken",
      lastPayerHandle: null,
    });
  });

  it("moves to the member after the latest payer", () => {
    expect(
      roundTurn(members, [
        spend("ken", "2026-07-27T18:15:00.000Z"),
        spend("ale", "2026-07-27T18:30:00.000Z"),
      ]),
    ).toEqual({
      currentHandle: "jo",
      lastPayerHandle: "ale",
    });
  });

  it("wraps back to the first member after the last member pays", () => {
    expect(roundTurn(members, [spend("jo", "2026-07-27T19:00:00.000Z")])).toEqual({
      currentHandle: "ken",
      lastPayerHandle: "jo",
    });
  });

  it("returns an empty rotation for an empty crew", () => {
    expect(roundTurn([], [])).toEqual({
      currentHandle: null,
      lastPayerHandle: null,
    });
  });

  it("skips a deleted member and keeps their past round as the latest", () => {
    const deleted = "x0123456789abcdef0123";
    const crew: RoundMemberDTO[] = [
      members[0]!,
      { handle: deleted, joinedAt: "2026-07-27T18:02:00.000Z" },
      members[1]!,
    ];
    expect(roundTurn(crew, [spend("ken", "2026-07-27T18:15:00.000Z")])).toEqual({
      currentHandle: "ale",
      lastPayerHandle: "ken",
    });
    expect(roundTurn(crew, [spend(deleted, "2026-07-27T18:15:00.000Z")])).toEqual({
      currentHandle: "ale",
      lastPayerHandle: deleted,
    });
    expect(roundTurn([{ handle: deleted, joinedAt: members[0]!.joinedAt }, members[0]!], [])).toEqual({
      currentHandle: "ken",
      lastPayerHandle: null,
    });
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

  it("shares spare pennies across repeated rounds regardless of the order rows arrive", () => {
    const group = members.slice(0, 2).reverse();
    const rounds = [firstRound, { ...firstRound, id: "test-2", recordedAt: later }];
    const tab = splitRoundTab(group, rounds.reverse());
    expect(tab?.people).toEqual([
      { handle: "fake_fox", paidPence: 2470, sharePence: 1235, roundsBought: 2 },
      { handle: "fake_owl", paidPence: 0, sharePence: 1235, roundsBought: 0 },
    ]);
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

  it("withholds a split when the recorded buyer cannot be matched to the group at the time", () => {
    expect(splitRoundTab(members, [{ ...firstRound, payerHandle: "fake_missing" }])).toBeNull();
    expect(splitRoundTab(members, [{ ...firstRound, payerHandle: "fake_wren" }])).toBeNull();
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
