import { expect, it } from "vitest";

import {
  buildHistoricPublication,
  // @ts-expect-error -- untyped .mjs module (resolves fine at runtime under vitest)
} from "../scripts/build_historic_index.mjs";

it("withholds a sentence filed as Wikipedia's words that nobody has checked", () => {
  const article = "https://en.wikipedia.org/wiki/Black_Lion,_Hammersmith";
  const { records, quarantined } = buildHistoricPublication({
    heritageCache: { "black lion": [
      { source: "wikipedia", fact: "A paraphrase the article never says.", sourceRef: article, unverifiedQuote: true },
      { source: "wikidata", fact: "pub in Hammersmith, London", sourceRef: article },
    ] },
    dataset: [{
      pub_name: "Black Lion", address: "2 S Black Lion Ln, London W6 9TJ",
      latitude: 51.4905, longitude: -0.24209, primary_borough: "Hammersmith and Fulham",
    }],
  });
  expect(records[0]?.facts).toEqual([{ source: "wikidata", fact: "pub in Hammersmith, London", sourceRef: article }]);
  expect(records[0]?.hook).toBe("pub in Hammersmith, London");
  expect(quarantined).toEqual([expect.objectContaining({ reason: "unverified-quote" })]);
});
