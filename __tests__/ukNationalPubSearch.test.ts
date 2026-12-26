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

  it("separates the Dublin and Glasgow Brazen Heads and keeps their map IDs", () => {
    const result = searchUkNationalPubs("Brazen Head", 8, undefined, true);
    expect(result.hits).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "venue-ie-n10013398691", address: expect.stringContaining("Dublin") }),
      expect.objectContaining({ id: "venue-uk-w161598268", address: expect.stringContaining("Glasgow") }),
    ]));
    expect(searchUkNationalPubs("Brazen Head Dublin", 8, undefined, true).hits.map((pub) => pub.id))
      .toEqual(["venue-ie-n10013398691"]);
  });

  it("matches a complete recorded postcode or Eircode without guessing nearby streets", () => {
    __setUkNationalPubSearchIndexForTests({
      pubs: [["n1", "Belfast pub", "Botanic Avenue, BT7 1JQ", 54.588, -5.933]],
      irelandPubs: [
        ["w2", "Dublin pub", "Dublin, D02 N725", 53.345, -6.264],
        ["n3", "Terenure pub", "Terenure, D6WX123", 53.31, -6.28],
        ["w4", "Unrelated pub", "XD02 N725", 53.312, -6.27],
      ],
    });
    const lookup = (query: string, closed?: Set<string>) =>
      searchUkNationalPubs(query, 8, closed, true).hits.map(pub => pub.id);
    expect(lookup("bt71jq")).toEqual(["venue-uk-n1"]);
    expect(lookup("d02n725")).toEqual(["venue-ie-w2"]);
    expect(lookup("D6W X123")).toEqual(["venue-ie-n3"]);
    expect(lookup("D02 N725", new Set(["w2"]))).toEqual([]);
    expect(lookup("BT7")).toEqual([]);
    expect(lookup("D02 N726")).toEqual([]);
    expect(searchUkNationalPubs("D02 N725").hits).toEqual([]);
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
});
