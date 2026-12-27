// Only draft from an edition that readers can check in the public archive.
import { buildLeagueTable, indexSummary } from "@/lib/pintIndex";
import { pintIndexMonthLabel } from "@/lib/pintIndexArchive";
import { loadPintIndexArchive } from "@/lib/pintIndexSnapshot.server";
import { formatPrice } from "@/lib/venues";

async function main() {
  const [month, borough, extra] = process.argv.slice(2);
  if (!month || extra !== undefined) throw new Error("Use a published YYYY-MM and an optional borough code, such as 2026-11 camden.");
  const edition = (await loadPintIndexArchive()).find((entry) => entry.archive.month === month);
  if (!edition) throw new Error("This month is missing from the verified public archive. No pitch.");
  const rows = buildLeagueTable(edition);
  const local = rows.find((row) => row.slug === borough);
  if (borough !== undefined && !local) throw new Error("No published sample for this borough code and month. No pitch.");
  const { averageGbp, pubCount, boroughCount } = indexSummary(rows);
  if (averageGbp === null) throw new Error("This edition has no qualifying prices. No pitch.");

  const label = pintIndexMonthLabel(month);
  const page = `https://pubmaxxing.com/pint-index/${month}`;
  const sample = `${pubCount.toLocaleString("en-GB")} ${pubCount === 1 ? "pub" : "pubs"} in ${boroughCount} London ${boroughCount === 1 ? "borough" : "boroughs"}`;
  const finding = `In ${label}, a pint averaged ${formatPrice(averageGbp)} across ${sample} in the PUBMAXX Pint Index.`;
  const lead = local && (local.pubCount === 1
    ? `Our ${label} sample included just one pub in ${local.name}. Its recorded pint price was ${formatPrice(local.averageGbp)}.`
    : `In ${local.name}, the ${label} sample averaged ${formatPrice(local.averageGbp)} per pint across ${local.pubCount} pubs.`);
  console.log([
    `DRAFT | ${label} | Revision ${edition.archive.revision}`,
    "",
    `Subject: ${local?.name ?? "London"} pint prices for your ${label} coverage`,
    "",
    "Hi [editor],",
    "",
    "I run PUBMAXX. These figures may help your readers budget for a night out.",
    ...(lead ? [lead] : []),
    finding,
    "We used the last recorded beer pint price at each venue that month and excluded estimates.",
    "The figures describe the sample. Individual pubs can charge different prices.",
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
