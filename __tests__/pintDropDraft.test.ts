import { describe, expect, it } from "vitest";

import {
  normalisePintDropDraft,
  pintDropDraftForPersistence,
  readPintDropDraft,
  readLastLoggedDrink,
  writeLastLoggedDrink,
  writePintDropSignInHandoff,
  takePintDropSignInHandoff,
  seededPintDropDraftForm,
  writePintDropDraft,
  type PintDropDraft,
} from "@/lib/pintDropDraft";
import { pintDropBeerFromSearch, pintDropServingFromSearch } from "@/lib/pintDropServing";

function makeStorage() {
  const values = new Map<string, string>();
  return {
    getItem(key: string) {
      return values.get(key) ?? null;
    },
    removeItem(key: string) {
      values.delete(key);
    },
    setItem(key: string, value: string) {
      values.set(key, value);
    },
  };
}

const DRAFT: PintDropDraft = {
  form: {
    price: "5.8",
    drink: "Guinness",
    measure: "pint",
    measureLabel: "",
    note: "Quiet corner table",
    era: "Tonight",
    withWho: "@sam",
  },
  visibility: "friends",
  vibeTags: ["quiet pint", "old local"],
  updatedAt: "2026-07-08T12:00:00.000Z",
};

describe("pint drop drafts", () => {
  it("carries a drink and serving together without seeding the amount paid", () => {
    const serving = { drink: "Fixture lime soda", measure: "other", measureLabel: "330 ml" } as const;
    expect(seededPintDropDraftForm(null, null, serving)).toMatchObject({
      ...serving,
      price: "",
    });
    expect(seededPintDropDraftForm(DRAFT.form, null, serving)).toEqual(DRAFT.form);
  });

  it("offers the named beer only at the requested pub and preserves a saved serving", () => {
    const query = "sel=pub-a&brand=guinness&log=1";
    const beer = (search: string) => pintDropBeerFromSearch(new URLSearchParams(search), "pub-a");
    const seed = beer(query);
    expect(seed).toEqual({ drink: "Guinness", measure: "pint", measureLabel: "" });
    expect(seededPintDropDraftForm(null, null, seed)).toMatchObject({ drink: "Guinness", price: "" });
    expect(seededPintDropDraftForm(DRAFT.form, null, seed)).toEqual(DRAFT.form);
    for (const search of ["sel=pub-a&brand=guinness", "log=1&brand=guinness", "sel=pub-b&brand=guinness&log=1",
      "sel=pub-a&brand=sipsmith&log=1", "sel=pub-a&brand=unknown&log=1",
      query + "&drink=wine", query + "&brand=pravha", query + "&logMeasure=bogus", query + "&price=6.50"]) {
      expect(beer(search)).toBeNull();
    }
    expect(beer(query + "&logMeasure=half")).toEqual({ drink: "Guinness", measure: "half", measureLabel: "" });
    const explicit = query + "&logDrink=Porter&logMeasure=half";
    expect(beer(explicit)).toBeNull();
    expect(pintDropServingFromSearch(new URLSearchParams(explicit), "pub-a")).toMatchObject({
      drink: "Porter", measure: "half",
    });
  });

  it("writes and reads a draft for one venue without leaking to another", () => {
    const storage = makeStorage();
    writePintDropDraft(storage, "venue-a", DRAFT);

    expect(readPintDropDraft(storage, "venue-a")).toMatchObject(DRAFT);
    expect(readPintDropDraft(storage, "venue-b")).toBeNull();
  });

  it("normalises invalid stored fields back to safe composer values", () => {
    const draft = normalisePintDropDraft({
      version: 2,
      form: {
        price: 7,
        drink: "Ale",
        note: "x".repeat(600),
        era: null,
        withWho: "@sam",
      },
      visibility: "private",
      vibeTags: ["cheap", "not-real", "cheap", "last train", "hidden gem", "date night", "old local"],
      updatedAt: "not-a-date",
    });

    expect(draft).toEqual({
      form: {
        price: "",
        drink: "Ale",
        measure: "pint",
        measureLabel: "",
        note: "x".repeat(500),
        era: "",
        withWho: "@sam",
      },
      visibility: "public",
      vibeTags: ["cheap", "last train", "hidden gem", "date night"],
      updatedAt: "1970-01-01T00:00:00.000Z",
    });
  });

  it("never serialises voice-derived text, including after a manual edit", () => {
    const storage = makeStorage();
    writePintDropDraft(storage, "venue-a", pintDropDraftForPersistence(DRAFT, "Typed before dictation"));
    expect(readPintDropDraft(storage, "venue-a")?.form).toMatchObject({ note: "Typed before dictation", drink: "Guinness" });
    const manuallyEditedTranscript = { ...DRAFT, form: { ...DRAFT.form, note: "Dictated transcript, then edited" } };
    writePintDropDraft(storage, "venue-a", pintDropDraftForPersistence(manuallyEditedTranscript, "Typed before dictation"));
    expect(readPintDropDraft(storage, "venue-a")?.form.note).toBe("Typed before dictation");
  });

  it("fails closed by scrubbing notes from legacy unversioned drafts", () => {
    expect(normalisePintDropDraft(DRAFT)?.form.note).toBe("");
  });

  it("fails soft when storage is unavailable", () => {
    const brokenStorage = {
      getItem() {
        throw new Error("blocked");
      },
      removeItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
    };

    expect(readPintDropDraft(brokenStorage, "venue-a")).toBeNull();
    expect(() => writePintDropDraft(brokenStorage, "venue-a", DRAFT)).not.toThrow();
  });
});

describe("seededPintDropDraftForm", () => {
  // #1462 — the landing's "Still £6.50?" promises the composer already holds
  // £6.50. The composer's own hydration is the only place that can keep that
  // promise, because it blanks the fields on every venue mount.
  it("seeds the price when the venue has no saved draft", () => {
    expect(seededPintDropDraftForm(null, "6.50")).toEqual({
      price: "6.50",
      drink: "",
      measure: "pint",
      measureLabel: "",
      note: "",
      era: "",
      withWho: "",
    });
  });

  it("leaves a venue with no draft and no seed exactly as it was", () => {
    expect(seededPintDropDraftForm(null, null)).toBe(null);
  });

  it("never overwrites a price the drinker already put in their own draft", () => {
    const own = {
      price: "5.80",
      drink: "Guinness",
      measure: "pint" as const,
      measureLabel: "",
      note: "",
      era: "",
      withWho: "",
    };
    expect(seededPintDropDraftForm(own, "6.50")).toBe(own);
  });

  it("still seeds a draft that holds a note but no figure", () => {
    const noPrice = {
      price: "",
      drink: "",
      measure: "pint" as const,
      measureLabel: "",
      note: "Quiet corner",
      era: "",
      withWho: "",
    };
    expect(seededPintDropDraftForm(noPrice, "6.50")).toEqual({ ...noPrice, price: "6.50" });
  });
});

it("prefills the last logged drink of the same account with its measure", () => {
  const storage = makeStorage();
  const wine = { drink: "House red", measure: "175ml", measureLabel: "" } as const;
  writeLastLoggedDrink(storage, "account-a", wine);
  expect(readLastLoggedDrink(storage, "account-a")).toEqual(wine);
  expect(seededPintDropDraftForm(null, null, readLastLoggedDrink(storage, "account-a"))).toMatchObject(wine);
  expect(readLastLoggedDrink(storage, "account-b")).toBeNull();
  expect(readLastLoggedDrink(storage, null)).toBeNull();
  writeLastLoggedDrink(storage, "account-a", { ...wine, drink: "   " });
  expect(readLastLoggedDrink(storage, "account-a")).toEqual(wine);
  // An older record holds no measure. The drink would come back as a pint.
  storage.setItem("pubmax:last-logged-drink:v1", JSON.stringify({ accountId: "account-a", drink: "House red" }));
  expect(readLastLoggedDrink(storage, "account-a")).toBeNull();
});

it("carries an entry to the chosen pub after sign-in, once", () => {
  const storage = makeStorage();
  writePintDropSignInHandoff(storage, "venue-a", DRAFT, "return-a", 1000);
  expect(takePintDropSignInHandoff(storage, "venue-b", "return-a", 1100)).toBeNull();
  expect(takePintDropSignInHandoff(storage, "venue-a", "return-a", 1100)?.form).toMatchObject({
    price: "5.8", drink: "Guinness", measure: "pint",
  });
  expect(takePintDropSignInHandoff(storage, "venue-a", "return-a", 1100)).toBeNull();
  writePintDropSignInHandoff(storage, "venue-a", DRAFT, "return-a", 1000);
  expect(takePintDropSignInHandoff(storage, "venue-a", "return-a", 1000 + 31 * 60_000)).toBeNull();
});

it.each([null, "another-return"])("rejects an unrelated return without consuming the originating handoff: %s", (token) => {
  const storage = makeStorage();
  writePintDropSignInHandoff(storage, "venue-a", DRAFT, "original-return", 1000);
  expect(takePintDropSignInHandoff(storage, "venue-a", token, 1100)).toBeNull();
  expect(takePintDropSignInHandoff(storage, "venue-a", "original-return", 1100)).toEqual(DRAFT);
  expect(takePintDropSignInHandoff(storage, "venue-a", "original-return", 1100)).toBeNull();
});
