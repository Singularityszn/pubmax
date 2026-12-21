import { afterEach, describe, expect, it } from "vitest";

import {
  __setUkNationalPubSearchIndexForTests,
  getUkNationalPubCatalog,
  searchUkNationalPubs,
} from "@/lib/ukNationalPubSearch.server";

afterEach(() => {
  __setUkNationalPubSearchIndexForTests(null);
});

describe("searchUkNationalPubs", () => {
  it("finds the reopened King's Lynn pub by either name and keeps its catalogue name current", () => {
    __setUkNationalPubSearchIndexForTests({
      pubs: [
        ["w286088040", "The Wildfowler", "32 Gayton Road", 52.75632, 0.42898],
        ["w394197103", "The Wildfowler", "", 52.75554, 0.29357],
      ],
    });
    const reopened = { id: "venue-uk-w286088040", name: "The Queen Elizabeth" };
    expect(searchUkNationalPubs("Queen Elizabeth").hits).toMatchObject([reopened]);
    expect(searchUkNationalPubs("Wildfowler").hits).toMatchObject([
      reopened, { id: "venue-uk-w394197103", name: "The Wildfowler" },
    ]);
    expect(searchUkNationalPubs("Wildfowler Gayton", 8, undefined, true).hits).toMatchObject([reopened]);
    expect(getUkNationalPubCatalog().pubs[0]).toMatchObject(reopened);
  });

  it.each([
    ["n603263788", "Two Brewers", "Dark Horse"],
    ["n583285623", "Number 15", "Fifteens of St Annes"],
    ["n3098361757", "The Old Falcon", "The Butchers Dog"],
    ["n429269516", "The Pike & Heron", "New Inn"],
    ["w156734417", "The Craft Beer Co", "The Catherine Eddowes"],
  ])("keeps searches for the old and current name on %s", (ref, old, current) => {
    __setUkNationalPubSearchIndexForTests({ pubs: [
      [ref, old, "", 51.5, -0.1],
      ["n12", old, "", 52.3, 0.12],
    ] });
    const pub = { id: `venue-uk-${ref}`, name: current };
    expect(searchUkNationalPubs(current).hits).toMatchObject([pub]);
    expect(searchUkNationalPubs(old).hits).toEqual(expect.arrayContaining([
      expect.objectContaining(pub),
      expect.objectContaining({ id: "venue-uk-n12", name: old }),
    ]));
    __setUkNationalPubSearchIndexForTests({ pubs: [[ref, "Next tenant", "", 51.5, -0.1]] });
    expect(searchUkNationalPubs("Next tenant").hits[0]?.name).toBe("Next tenant");
  });

  it("leaves a subsequent name from the mapper alone", () => {
    __setUkNationalPubSearchIndexForTests({ pubs: [["w286088040", "Next Name", "", 52.75632, 0.42898]] });
    expect(searchUkNationalPubs("Next Name").hits[0]?.name).toBe("Next Name");
    expect(searchUkNationalPubs("Wildfowler").hits).toEqual([]);
  });

  it("keeps town names separate from parts of other words in addresses", () => {
    __setUkNationalPubSearchIndexForTests({ pubs: [
      ["n1", "Terrace Inn", "Penkhull New Road, Stoke-on-Trent", 53, -2.2],
      ["n2", "The New Inn", "Market Place, Hull, HU1 1AA", 53.7, -0.34],
      ["n3", "The New Inn", "Market Place, Penkhull", 53, -2.2],
    ] });
    const find = (query: string) => searchUkNationalPubs(query, 8, undefined, true).hits.map(hit => hit.id);
    expect(find("New Inn Hull")).toEqual(["venue-uk-n2"]);
    expect(find("New Inn HU1 1AA")).toEqual(["venue-uk-n2"]);
    expect(find("Terrace Inn Stoke on Trent")).toEqual(["venue-uk-n1"]);
    expect(find("New Inn Market Place")).toEqual(["venue-uk-n2", "venue-uk-n3"]);
    expect(find("New Inn Stoke")).toEqual([]);
  });

  it("ranks an exact name ahead of a substring", () => {
    __setUkNationalPubSearchIndexForTests({
      pubs: [
        ["n1", "The Crown", "Hackney", 51.54, -0.05],
        ["n2", "Crown and Anchor", "Poplar", 51.51, -0.02],
        ["w9", "Philharmonic Dining Rooms", "Liverpool", 53.4, -2.97],
      ],
    });
    const { status, hits } = searchUkNationalPubs("The Crown", 5);
    expect(status).toBe("ready");
    expect(hits[0]?.name).toBe("The Crown");
    expect(hits[0]?.id).toBe("venue-uk-n1");
  });

  it("finds a distant notable pub by name", () => {
    __setUkNationalPubSearchIndexForTests({
      pubs: [
        ["w9", "Philharmonic Dining Rooms", "Liverpool", 53.4, -2.97],
        ["n1", "The Crown", "Hackney", 51.54, -0.05],
      ],
    });
    const { hits } = searchUkNationalPubs("Philharmonic", 5);
    expect(hits.some((hit) => hit.name.includes("Philharmonic"))).toBe(true);
  });

  it("gives word prefixes priority for single words and keeps phrase substrings alphabetical", () => {
    __setUkNationalPubSearchIndexForTests({
      pubs: [
        ["n1", "Aycrown and Rose", "", 51.54, -0.05],
        ["n2", "The Crown and Anchor", "", 51.51, -0.02],
        ["n3", "Crown and Shield", "", 51.53, -0.04],
      ],
    });
    expect(searchUkNationalPubs("crown").hits.map((hit) => hit.name)).toEqual([
      "Crown and Shield",
      "The Crown and Anchor",
      "Aycrown and Rose",
    ]);
    expect(searchUkNationalPubs("crown and").hits.map((hit) => hit.name)).toEqual([
      "Crown and Shield",
      "Aycrown and Rose",
      "The Crown and Anchor",
    ]);
  });

  it("hides a permanently closed pub from name search", () => {
    __setUkNationalPubSearchIndexForTests({
      pubs: [
        ["n1", "The Crown", "Hackney", 51.54, -0.05],
        ["n2", "The Anchor", "Hackney", 51.55, -0.06],
      ],
    });
    const { hits } = searchUkNationalPubs("The", 5, new Set(["n1"]));
    expect(hits.map((hit) => hit.name)).toEqual(["The Anchor"]);
  });

  it("returns no hits for a tiny query", () => {
    __setUkNationalPubSearchIndexForTests({
      pubs: [["n1", "The Crown", "Hackney", 51.54, -0.05]],
    });
    expect(searchUkNationalPubs("T", 5).hits).toEqual([]);
  });
});
