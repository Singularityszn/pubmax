
import { describe, expect, it } from "vitest";

import {
  historicIndexHref,
  paginateIndexRows,
  parseHistoricFilterQuery,
  parsePubsFilterQuery,
  pubsIndexHref,
} from "@/lib/pageFilters";

describe("index server/client boundaries", () => {
  it("keeps unknown URL filters at honest defaults", () => {
    expect(
      parseHistoricFilterQuery({ borough: "../../secret", sort: "random" }),
    ).toEqual({
      borough: null,
      listedOnly: false,
      hasDate: false,
      sort: "oldest",
      page: 1,
    });
    expect(parsePubsFilterQuery({ source: "unknown", zone: "99" })).toEqual({
      source: "all",
      zone: null,
      page: 1,
    });
  });

  it("keeps each server-rendered index page inside the card budget", () => {
    const rows = Array.from({ length: 119 }, (_, index) => index);
    expect(paginateIndexRows(rows, 1)).toMatchObject({
      page: 1,
      totalPages: 5,
      rows: { length: 24 },
    });
    expect(paginateIndexRows(rows, 99)).toMatchObject({
      page: 5,
      totalPages: 5,
      rows: { length: 23 },
    });
  });

  it("keeps active filters in crawlable pagination links", () => {
    expect(
      historicIndexHref(
        {
          borough: "Camden",
          listedOnly: true,
          hasDate: false,
          sort: "az",
          page: 1,
        },
        2,
      ),
    ).toBe("/historic?borough=Camden&listed=1&sort=az&page=2");
    expect(
      pubsIndexHref(
        { source: "youngs.co.uk", zone: 2, page: 1 },
        3,
      ),
    ).toBe("/pubs?source=youngs.co.uk&zone=2&page=3");
  });
});
