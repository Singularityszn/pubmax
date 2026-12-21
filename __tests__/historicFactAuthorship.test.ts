import { expect, it } from "vitest";

import {
  buildHistoricPublication,
  // @ts-expect-error -- untyped .mjs module (resolves fine at runtime under vitest)
} from "../scripts/build_historic_index.mjs";
import { factCredit, OUR_NOTE } from "@/lib/historicFilter";

const article = "https://en.wikipedia.org/wiki/Black_Lion,_Hammersmith";
const build = (wikipedia: Record<string, unknown>) => buildHistoricPublication({
  heritageCache: { "black lion": [
    { source: "wikipedia", sourceRef: article, ...wikipedia },
    { source: "wikidata", fact: "pub in Hammersmith, London", sourceRef: article },
  ] },
  dataset: [{
    pub_name: "Black Lion", address: "2 S Black Lion Ln, London W6 9TJ",
    latitude: 51.4905, longitude: -0.24209, primary_borough: "Hammersmith and Fulham",
  }],
});

it("withholds a sentence filed as Wikipedia's words that nobody has confirmed", () => {
  const { records, quarantined } = build({ fact: "A paraphrase the article never says.", unverifiedQuote: true });
  expect(records[0]?.facts).toEqual([{ source: "wikidata", fact: "pub in Hammersmith, London", sourceRef: article }]);
  expect(records[0]?.hook).toBe("pub in Hammersmith, London");
  expect(quarantined).toEqual([expect.objectContaining({ reason: "unverified-quote" })]);
});

it("credits a checked paraphrase to us, with the article as further reading", () => {
  const fact = "The Black Lion is a riverside pub in Hammersmith.";
  const { records } = build({ fact, paraphrase: true });
  const published = records[0]?.facts.find((f: { fact: string }) => f.fact === fact);
  expect(published).toEqual({ source: "wikipedia", fact, sourceRef: article, paraphrase: true });
  expect(factCredit(published)).toEqual({
    kind: "attributed", author: OUR_NOTE, readMore: { label: "Wikipedia", href: article },
  });
});
