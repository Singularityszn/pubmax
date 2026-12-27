// Only draft from an edition that readers can check in the public archive.
import { buildLeagueTable, indexSummary } from "@/lib/pintIndex";
import { pintIndexMonthLabel } from "@/lib/pintIndexArchive";
import { loadPintIndexArchive } from "@/lib/pintIndexSnapshot.server";
import { formatPrice } from "@/lib/venues";

async function main() {
  const [month, extra] = process.argv.slice(2);
  if (!month || extra !== undefined) throw new Error("Choose one published month in YYYY-MM format.");
  const edition = (await loadPintIndexArchive()).find((entry) => entry.archive.month === month);
  if (!edition) throw new Error("This month is missing from the verified public archive. No pitch.");
  const { averageGbp, pubCount, boroughCount } = indexSummary(buildLeagueTable(edition));
  if (averageGbp === null) throw new Error("This edition has no qualifying prices. No pitch.");

  const label = pintIndexMonthLabel(month);
  const page = `https://pubmaxxing.com/pint-index/${month}`;
  const sample = `${pubCount.toLocaleString("en-GB")} ${pubCount === 1 ? "pub" : "pubs"} in ${boroughCount} London ${boroughCount === 1 ? "borough" : "boroughs"}`;
  const finding = `In ${label}, a pint averaged ${formatPrice(averageGbp)} across ${sample} in the PUBMAXX Pint Index.`;
  console.log([
    `DRAFT | ${label} | Revision ${edition.archive.revision}`,
    "",
    `Subject: London pint prices for your ${label} coverage`,
    "",
    "Hi [editor],",
    "",
    "I run PUBMAXX. I read your piece on [topic] and thought this might help readers put the prices in context.",
    finding,
    "The figure describes that month's sample. Individual pubs can charge different prices.",
    "",
    `You can check the table and method here: ${page}`,
    `Download the figures: ${page}/data.csv`,
    "If you use the figure, please link to the dated edition so readers can check it.",
    "",
    "Karan",
    "",
    "Citation for editors",
    `PUBMAXX. London Pint Index, ${label}, revision ${edition.archive.revision}. ${page}`,
  ].join("\n"));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Cannot prepare a pitch.");
  process.exitCode = 1;
});
