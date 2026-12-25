// The four behaviours a green trust pill rests on (#1354).
//
// Before this lane, `lib/pintIndex.ts` refused a `confirmed_pint_drop` source
// without a `confirmationId` and nothing in the tree minted one, so green was
// unreachable. These cases hold the producer to the rules ADR 0010 already set
// for a Community Price, read through the Pint Drop lane's own authority key.

import { beforeEach, describe, expect, it, vi } from "vitest";

import { DAY_MS } from "@/lib/dayMs";
import {
  confirmationIsLive,
  confirmedPriceInputFor,
  findSecondReporterConfirmation,
  isPintDropConfirmationBasis,
  readSecondReporter,
  type ConfirmableDrop,
} from "@/lib/pintDropConfirmation";
import { priceStandingFor } from "@/lib/priceTier";
import { authoritativePriceDrop, confirmedPriceDrop } from "@/lib/venues";
import { __resetPintDrops, addPintDrop, type PintDrop } from "@/lib/pintDrops";
import {
  confirmPintDropByModerator,
  runSecondReporterPass,
} from "@/lib/pintDropConfirm.server";

const NOW = Date.parse("2026-09-03T20:00:00.000Z");
const VENUE = "venue-confirm-1354";

function drop(overrides: Partial<PintDrop> & { id: string }): PintDrop {
  return {
    venueId: VENUE,
    handle: "karan",
    drink: "Pint",
    priceGbp: 4.2,
    passedDownNote: "",
    era: "",
    provenance: "contributor",
    status: "visible",
    visibility: "public",
    createdAt: new Date(NOW - DAY_MS).toISOString(),
    ...overrides,
  } as PintDrop;
}

function candidates(...rows: PintDrop[]): ConfirmableDrop[] {
  return rows as unknown as ConfirmableDrop[];
}

describe("second independent reporter", () => {
  it("confirms a price when a second authority key reports the same figure inside the window", () => {
    const pair = findSecondReporterConfirmation(
      candidates(
        drop({ id: "a", authorityKey: "key-one", priceGbp: 4.2 }),
        drop({ id: "b", authorityKey: "key-two", priceGbp: 4.2 }),
      ),
      NOW,
    );
    expect(pair).not.toBeNull();
    expect(new Set([pair?.dropId, pair?.confirmingDropId])).toEqual(
      new Set(["a", "b"]),
    );
  });

  it("mints nothing over a DIFFERENT price, however close (captain 7 Sept 2026)", () => {
    // £4.20 and £4.50 sit inside the community lane's 50p floor and used to
    // mint a confirmation over a figure one of the two drinkers never paid.
    // A different price is a third drop.
    expect(
      findSecondReporterConfirmation(
        candidates(
          drop({ id: "a", authorityKey: "key-one", priceGbp: 4.2 }),
          drop({ id: "b", authorityKey: "key-two", priceGbp: 4.5 }),
        ),
        NOW,
      ),
    ).toBeNull();
  });

  it("mints nothing when two drinkers agree on a figure for DIFFERENT drinks", () => {
    expect(
      findSecondReporterConfirmation(
        candidates(
          drop({ id: "a", authorityKey: "key-one", priceGbp: 4.2, drink: "Guinness" }),
          drop({ id: "b", authorityKey: "key-two", priceGbp: 4.2, drink: "Camden Hells" }),
        ),
        NOW,
      ),
    ).toBeNull();
  });

  it("does not confirm when the same reporter logs twice", () => {
    // One account, two nights, the same figure. ADR 0010's whole point is
    // INDEPENDENCE, and a Pint Drop's independence is its authority key.
    expect(
      findSecondReporterConfirmation(
        candidates(
          drop({ id: "a", authorityKey: "key-one", priceGbp: 4.2 }),
          drop({
            id: "b",
            authorityKey: "key-one",
            priceGbp: 4.2,
            createdAt: new Date(NOW - 2 * DAY_MS).toISOString(),
          }),
        ),
        NOW,
      ),
    ).toBeNull();
  });

  it("does not confirm two anonymous reports from one account", () => {
    // #1436: an anonymous drop now carries the account's own authority key, so
    // the anonymous lane buys a drinker no second voice. One account is one
    // key, whichever lane each drop was posted in.
    expect(
      findSecondReporterConfirmation(
        candidates(
          drop({
            id: "a",
            visibility: "anonymous",
            authorityKey: "key-one",
            priceGbp: 4.2,
          }),
          drop({
            id: "b",
            visibility: "anonymous",
            authorityKey: "key-one",
            priceGbp: 4.2,
            createdAt: new Date(NOW - 2 * DAY_MS).toISOString(),
          }),
        ),
        NOW,
      ),
    ).toBeNull();
  });

  it("confirms an anonymous report against another account's public one", () => {
    const pair = findSecondReporterConfirmation(
      candidates(
        drop({
          id: "a",
          visibility: "anonymous",
          authorityKey: "key-one",
          priceGbp: 4.2,
        }),
        drop({ id: "b", authorityKey: "key-two", priceGbp: 4.2 }),
      ),
      NOW,
    );
    expect(pair).not.toBeNull();
    expect(new Set([pair?.dropId, pair?.confirmingDropId])).toEqual(
      new Set(["a", "b"]),
    );
  });

  it("does not confirm two unattributed reports", () => {
    // No authority key is no voice at all in this lane (migration 0117), which
    // is stricter than ADR 0010's single shared anonymous bucket and stays on
    // the safe side of it.
    expect(
      findSecondReporterConfirmation(
        candidates(drop({ id: "a" }), drop({ id: "b" })),
        NOW,
      ),
    ).toBeNull();
  });

  it("does not confirm a second report outside the tolerance", () => {
    expect(
      findSecondReporterConfirmation(
        candidates(
          drop({ id: "a", authorityKey: "key-one", priceGbp: 4.2 }),
          drop({ id: "b", authorityKey: "key-two", priceGbp: 7.5 }),
        ),
        NOW,
      ),
    ).toBeNull();
  });

  it("confirms when the agreeing report is old", () => {
    expect(
      findSecondReporterConfirmation(
        candidates(
          drop({ id: "a", authorityKey: "key-one" }),
          drop({
            id: "b",
            authorityKey: "key-two",
            createdAt: new Date(NOW - 400 * DAY_MS).toISOString(),
          }),
        ),
        NOW,
      ),
    ).not.toBeNull();
  });

  it("does not re-mint over a venue that already holds a live confirmation", () => {
    expect(
      findSecondReporterConfirmation(
        candidates(
          drop({
            id: "a",
            authorityKey: "key-one",
            confirmation: {
              confirmationId: "held",
              confirmedAt: new Date(NOW - DAY_MS).toISOString(),
              basis: "second_reporter",
              confirmingDropId: "b",
            },
          }),
          drop({ id: "b", authorityKey: "key-two" }),
        ),
        NOW,
      ),
    ).toBeNull();
  });
});

describe("a confirmation does not age out", () => {
  it("stays live however old it is", () => {
    const fresh = {
      confirmationId: "one",
      confirmedAt: new Date(NOW - 29 * DAY_MS).toISOString(),
      basis: "second_reporter" as const,
    };
    const aged = {
      confirmationId: "two",
      confirmedAt: new Date(NOW - 400 * DAY_MS).toISOString(),
      basis: "second_reporter" as const,
    };
    expect(confirmationIsLive(fresh, NOW)).toBe(true);
    expect(confirmationIsLive(aged, NOW)).toBe(true);
    expect(confirmationIsLive({ ...aged, confirmedAt: new Date(NOW + DAY_MS).toISOString() }, NOW)).toBe(false);

    const freshRow = candidates(
      drop({ id: "a", priceGbp: 4.2, confirmation: fresh }),
      drop({ id: "b", priceGbp: 4.2, confirmation: fresh }),
    );
    expect(confirmedPriceInputFor(freshRow, NOW)).toEqual({
      priceGbp: 4.2,
      observedAt: fresh.confirmedAt,
    });
    expect(priceStandingFor({ confirmed: confirmedPriceInputFor(freshRow, NOW) })).toMatchObject(
      { standing: "confirmed", reason: "confirmed", priceGbp: 4.2 },
    );
  });

  it("reports the freshest live confirmation at the venue", () => {
    const older = new Date(NOW - 20 * DAY_MS).toISOString();
    const newer = new Date(NOW - 2 * DAY_MS).toISOString();
    expect(
      confirmedPriceInputFor(
        candidates(
          drop({
            id: "a",
            confirmation: { confirmationId: "old", confirmedAt: older, basis: "moderator" },
          }),
          drop({
            id: "b",
            confirmation: { confirmationId: "new", confirmedAt: newer, basis: "moderator" },
          }),
        ),
        NOW,
      )?.observedAt,
    ).toBe(newer);
  });
});

describe("a confirmed half blocks nothing (F-7)", () => {
  // The 0147 backfill writes the `measure` column ALONE, so a row flagged back
  // out of the pint lane keeps the `confirmation_id` it was minted with. The
  // Arnos Arms row is exactly that: a confirmed £2.60 now reading `half`.
  const CONFIRMED_HALF = drop({
    id: "half-a",
    priceGbp: 2.6,
    measure: "half",
    authorityKey: "key-half",
    confirmation: {
      confirmationId: "stale-half",
      confirmedAt: new Date(NOW - 2 * DAY_MS).toISOString(),
      basis: "second_reporter" as const,
    },
  });

  it("is not the venue's live confirmation", () => {
    expect(confirmedPriceInputFor(candidates(CONFIRMED_HALF), NOW)).toBeNull();
  });

  it("lets two real pint drinkers mint their own confirmation", () => {
    const pair = findSecondReporterConfirmation(
      candidates(
        CONFIRMED_HALF,
        drop({ id: "pint-a", priceGbp: 5.5, authorityKey: "key-one" }),
        drop({ id: "pint-b", priceGbp: 5.5, authorityKey: "key-two" }),
      ),
      NOW,
    );
    expect(pair).not.toBeNull();
    expect(new Set([pair?.dropId, pair?.confirmingDropId])).toEqual(
      new Set(["pint-a", "pint-b"]),
    );
  });

  it("never answers a caller `already_confirmed` over the half's own figure", () => {
    expect(
      readSecondReporter(
        candidates(
          CONFIRMED_HALF,
          drop({ id: "pint-a", priceGbp: 5.5, authorityKey: "key-one" }),
        ),
        NOW,
        "key-two",
      ),
    ).toEqual({ kind: "awaiting" });
  });
});

describe("the minted record", () => {
  beforeEach(() => {
    __resetPintDrops();
    vi.restoreAllMocks();
  });

  it("mints one id across both drops of a confirmed pair", async () => {
    addPintDrop(drop({ id: "a", authorityKey: "key-one", priceGbp: 4.2 }));
    addPintDrop(drop({ id: "b", authorityKey: "key-two", priceGbp: 4.2 }));

    const outcome = await runSecondReporterPass(VENUE, NOW);
    const confirmation = outcome.status === "confirmed" ? outcome.confirmation : undefined;
    expect(confirmation?.basis).toBe("second_reporter");
    expect(confirmation?.confirmationId).toMatch(/[0-9a-f-]{36}/);
    expect(confirmation?.confirmingDropId).toBeTruthy();

    const { pintDropsStore } = await import("@/lib/pintDropsStore");
    const rows = await pintDropsStore().listConfirmationCandidates(VENUE);
    const ids = rows.map((row) => row.confirmation?.confirmationId);
    expect(ids).toEqual([confirmation?.confirmationId, confirmation?.confirmationId]);
  });

  it("does not mint a second confirmation for a third agreeing drinker", async () => {
    addPintDrop(drop({ id: "a", authorityKey: "key-one" }));
    addPintDrop(drop({ id: "b", authorityKey: "key-two" }));
    const first = await runSecondReporterPass(VENUE, NOW);
    addPintDrop(drop({ id: "c", authorityKey: "key-three" }));
    expect((await runSecondReporterPass(VENUE, NOW)).status).not.toBe("confirmed");

    const { pintDropsStore } = await import("@/lib/pintDropsStore");
    const rows = await pintDropsStore().listConfirmationCandidates(VENUE);
    expect(rows.find((row) => row.id === "c")?.confirmation).toBeUndefined();
    expect(rows.find((row) => row.id === "a")?.confirmation?.confirmationId).toBe(
      first.status === "confirmed" ? first.confirmation.confirmationId : "not confirmed",
    );
  });

  it("mints an id when a moderator confirms one drop, naming no peer", async () => {
    addPintDrop(drop({ id: "solo", authorityKey: "key-one" }));
    const confirmation = await confirmPintDropByModerator("solo", NOW);
    expect(confirmation?.basis).toBe("moderator");
    expect(confirmation?.confirmationId).toMatch(/[0-9a-f-]{36}/);
    expect(confirmation?.confirmingDropId).toBeUndefined();
    expect(isPintDropConfirmationBasis(confirmation?.basis)).toBe(true);
    // Already confirmed: a second moderator tap changes nothing.
    expect(await confirmPintDropByModerator("solo", NOW)).toBeNull();
    expect(await confirmPintDropByModerator("unknown-id", NOW)).toBeNull();
  });
});

// A pair confirmed at £4.50 five days ago, both rows carrying ONE record.
const PAIR_AT_450 = {
  confirmationId: "conf-450",
  confirmedAt: new Date(NOW - 5 * DAY_MS).toISOString(),
  basis: "second_reporter" as const,
  confirmingDropId: "b",
};

function pairAt450(): [PintDrop, PintDrop] {
  return [
    drop({
      id: "a",
      authorityKey: "key-one",
      priceGbp: 4.5,
      createdAt: new Date(NOW - 6 * DAY_MS).toISOString(),
      confirmation: PAIR_AT_450,
    }),
    drop({
      id: "b",
      authorityKey: "key-two",
      priceGbp: 4.5,
      createdAt: new Date(NOW - 5 * DAY_MS).toISOString(),
      confirmation: PAIR_AT_450,
    }),
  ];
}

describe("a later drinker at a confirmed pub (F12)", () => {
  it.each([
    { priceGbp: 5.2, drink: "Pint" },
    { priceGbp: 4.5, drink: "Guinness" },
  ])("does not call a new report a repeat of older reports: %o", async (current) => {
    __resetPintDrops();
    const rows = [
      ...pairAt450(),
      drop({
        id: "repeat", authorityKey: "key-one", priceGbp: 4.5,
        createdAt: new Date(NOW - 4 * DAY_MS).toISOString(),
      }),
      drop({
        id: "current", authorityKey: "key-one", ...current,
        createdAt: new Date(NOW).toISOString(),
      }),
    ];
    rows.forEach(addPintDrop);
    expect(await runSecondReporterPass(VENUE, NOW, "key-one", "current")).toEqual({
      status: "awaiting_second_drinker",
    });
  });

  it("is never told that a different figure was already confirmed", () => {
    const reading = readSecondReporter(
      candidates(
        ...pairAt450(),
        drop({ id: "c", authorityKey: "key-three", priceGbp: 5.2 }),
        drop({ id: "d", authorityKey: "key-four", priceGbp: 5.2, createdAt: new Date(NOW).toISOString() }),
      ),
      NOW,
      "key-four",
      "d",
    );
    expect(reading.kind).not.toBe("already_confirmed");
  });

  it("is told the price was already confirmed when their figure agrees with it", () => {
    expect(
      readSecondReporter(
        candidates(
          ...pairAt450(),
          drop({ id: "c", authorityKey: "key-three", priceGbp: 4.5, createdAt: new Date(NOW).toISOString() }),
        ),
        NOW,
        "key-three",
        "c",
      ),
    ).toEqual({ kind: "already_confirmed", confirmation: PAIR_AT_450 });
  });
});

describe("a confirmed pair with one drop withdrawn (F13)", () => {
  beforeEach(() => {
    __resetPintDrops();
  });

  it("stands only while both drops of the pair are in the list", () => {
    const [a, b] = pairAt450();
    expect(authoritativePriceDrop(candidates(a, b), NOW)?.priceGbp).toBe(4.5);
    expect(authoritativePriceDrop(candidates(a), NOW)).toBeNull();
    expect(authoritativePriceDrop(candidates(b), NOW)).toBeNull();
  });

  it.each(["invalid", new Date(NOW + DAY_MS).toISOString()])(
    "keeps the confirmation when the partner date is %s",
    (createdAt) => {
      const [a, b] = pairAt450();
      const rows = [a, { ...b, createdAt }];
      expect(confirmedPriceInputFor(candidates(...rows), NOW)).not.toBeNull();
      expect(confirmedPriceDrop(rows, NOW)).toBe(a);
    },
  );

  it("stops reading Confirmed once a moderator hides the second drop", async () => {
    addPintDrop(drop({ id: "a", authorityKey: "key-one", priceGbp: 3 }));
    addPintDrop(drop({ id: "b", authorityKey: "key-two", priceGbp: 3 }));
    expect((await runSecondReporterPass(VENUE, NOW)).status).toBe("confirmed");

    const { pintDropsStore } = await import("@/lib/pintDropsStore");
    expect(await pintDropsStore().moderate("b", "hidden")).toBe(true);
    const rows = await pintDropsStore().listConfirmationCandidates(VENUE);
    expect(rows.map((row) => row.id)).toEqual(["a"]);
    expect(confirmedPriceInputFor(rows, NOW)).toBeNull();
  });
});

describe("a newer agreed price at a confirmed pub (K13)", () => {
  beforeEach(() => {
    __resetPintDrops();
  });

  const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY_MS).toISOString();

  it("lets two later drinkers who agree on a new price replace the confirmation", async () => {
    [
      ...pairAt450(),
      drop({ id: "c", authorityKey: "key-three", priceGbp: 5.2, createdAt: at(2) }),
      drop({ id: "d", authorityKey: "key-four", priceGbp: 5.2, createdAt: at(0) }),
    ].forEach(addPintDrop);

    const outcome = await runSecondReporterPass(VENUE, NOW, "key-four", "d");
    expect(outcome.status).toBe("confirmed");
    expect(outcome.status === "confirmed" && new Set(outcome.dropIds)).toEqual(new Set(["c", "d"]));

    const { pintDropsStore } = await import("@/lib/pintDropsStore");
    const rows = await pintDropsStore().listConfirmationCandidates(VENUE);
    expect(confirmedPriceInputFor(rows, NOW)?.priceGbp).toBe(5.2);
    expect(priceStandingFor({ confirmed: confirmedPriceInputFor(rows, NOW) }).priceGbp).toBe(5.2);
  });

  it("replaces the confirmed price even when more later reports repeat it", async () => {
    [
      ...pairAt450(),
      drop({ id: "c", authorityKey: "key-three", priceGbp: 4.5, createdAt: at(4) }),
      drop({ id: "d", authorityKey: "key-four", priceGbp: 4.5, createdAt: at(3) }),
      drop({ id: "e", authorityKey: "key-five", priceGbp: 4.5, createdAt: at(2) }),
      drop({ id: "f", authorityKey: "key-six", priceGbp: 5.2, createdAt: at(1) }),
      drop({ id: "g", authorityKey: "key-seven", priceGbp: 5.2, createdAt: at(0) }),
    ].forEach(addPintDrop);

    const outcome = await runSecondReporterPass(VENUE, NOW, "key-seven", "g");
    expect(outcome.status).toBe("confirmed");
    expect(outcome.status === "confirmed" && new Set(outcome.dropIds)).toEqual(new Set(["f", "g"]));

    const { pintDropsStore } = await import("@/lib/pintDropsStore");
    const rows = await pintDropsStore().listConfirmationCandidates(VENUE);
    expect(confirmedPriceInputFor(rows, NOW)?.priceGbp).toBe(5.2);
  });

  it("does not re-mint when the later pair agrees with the confirmed price", () => {
    expect(
      findSecondReporterConfirmation(
        candidates(
          ...pairAt450(),
          drop({ id: "c", authorityKey: "key-three", priceGbp: 4.5, createdAt: at(2) }),
          drop({ id: "d", authorityKey: "key-four", priceGbp: 4.5, createdAt: at(0) }),
        ),
        NOW,
      ),
    ).toBeNull();
  });

  it("does not count a report made before the confirmation as newer evidence", () => {
    expect(
      findSecondReporterConfirmation(
        candidates(
          ...pairAt450(),
          drop({ id: "c", authorityKey: "key-three", priceGbp: 5.2, createdAt: at(7) }),
          drop({ id: "d", authorityKey: "key-four", priceGbp: 5.2, createdAt: at(0) }),
        ),
        NOW,
      ),
    ).toBeNull();
  });
});
