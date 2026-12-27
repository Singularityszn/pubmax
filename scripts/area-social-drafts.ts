// Run with npm run growth:area -- piccadilly-soho. Only the captain posts.
import { areaLandingRoute } from "@/lib/areaLanding";
import { loadAreaLanding } from "@/lib/areaLanding.server";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import { pintObservationTime } from "@/lib/comparablePint.mjs";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { cheapestAnswer } from "@/lib/answerFirst";
import { nearbyAreaSuffix } from "@/lib/pricedLanding";

async function main() {
  const [slug, extra] = process.argv.slice(2);
  if (!slug || extra !== undefined) throw new Error("Give one London area slug, such as camden.");
  const area = await loadAreaLanding(slug);
  if (!area) throw new Error("No published area guide. Skip this post.");
  const row = area.rows[0];
  const drink = formatDrinkTagName(row.pintName);
  const place = `${row.nearbyArea ? "around" : "in"} ${area.areaName}`;
  const observed = pintObservationTime(row.observedAt ?? undefined);
  const answer = cheapestAnswer(`pint ${place}`, {
    priceGbp: row.priceGbp, venueName: row.venueName, drink, venueSuffix: nearbyAreaSuffix(row),
  });
  if (observed === null || !answer.drink || !row.branchAddress || !(row.priceGbp > 0)) {
    throw new Error("No dated, named pint with a branch address. Skip this post.");
  }

  const guide = `https://pubmaxxing.com${areaLandingRoute(area.areaSlug)}`;
  console.log([
    `DRAFT | ${area.areaName} | Check the listing before posting`,
    `Internal check only: ${formatObservedDate(new Date(observed))}`,
    `Branch check: ${row.venueName}, ${row.branchAddress}`,
    "",
    "Short video",
    `1. Show the sign. How much for a pint of ${answer.drink} at ${row.venueName}?`,
    "2. Pause on the guide with the price covered.",
    `3. Reveal the listing. ${answer.price} for a pint of ${answer.drink}.`,
    "4. Show the map from the guide. Where would you meet?",
    "",
    "Caption",
    answer.text,
    `Compare the pubs and pick a meeting place. ${guide}`,
    "",
    "Community discussion",
    `Where would you meet friends ${place} if you wanted a reasonably priced pint?`,
    `I built PUBMAXX. ${answer.text} Here’s the list I used. ${guide}`,
  ].join("\n"));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Cannot prepare the draft.");
  process.exitCode = 1;
});
