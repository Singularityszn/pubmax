import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

import { BRAND_NAME } from "@/lib/brandNaming";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { formatGbp } from "@/lib/formatGbp";
import { londonDayKey } from "@/lib/londonHour";
import { pintDisplayName } from "@/lib/pubPintRows";
import { loadRegionalPubPints, type RegionalPints } from "@/lib/regionalPubPints.server";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";

const AREAS = ["liverpool", "birmingham"] as const;
const WINDOW_DAYS = 30;
// The map preserves 10p steps. A £4.99 link would round up to £5.
const MAP_CAP = 4.90;

function sample(region: RegionalPints) {
  const { city, displayName, pubs } = region;
  const under = pubs.filter(({ priceGbp }) => priceGbp < 5);
  const examples = under.filter(({ priceGbp, pintName }) => priceGbp <= MAP_CAP && pintName?.trim()).slice(0, 3);
  const [lead, second] = examples;
  if (!lead || !second) throw new Error(`Hold ${displayName}. Fewer than two recent examples fit the map.`);
  const query = new URLSearchParams({ max: MAP_CAP.toFixed(2), sel: lead.id });
  return {
    displayName, city, examples, total: pubs.length, matches: under.length,
    link: PRODUCTION_SITE_ORIGIN + cityAwareMapPath(city, query),
  };
}

type Sample = ReturnType<typeof sample>;

function brief({ displayName, examples, matches, total, link }: Sample, today: string) {
  return `## ${displayName}

### Caption

${displayName}, can you find a pint under a fiver? In the 30 days to ${today}, ${matches} of the ${total} pubs in our ${displayName} area sample listed one. Prices can change. Check the board and tell us what your local charges.

[Open the map at £4.90 or less](${link})

### Creator notes

Start on the pub sign. Show the drink name, full pint measure and price on the board with permission. Cut to the same pub on the map. Ask which local to check next. This is a price hunt for adults. No purchase is needed.

${examples.map((pub) => `- [${pub.name}](${PRODUCTION_SITE_ORIGIN}/pubs/${encodeURIComponent(pub.id)}) · ${pintDisplayName(pub.pintName ?? "")} · ${formatGbp(pub.priceGbp)} on ${formatObservedDate(new Date(pub.observedOn))}`).join("\n")}

The count covers featured pints below £5. The map uses a £4.90 limit and can also show older records and estimates. Check recent prices, hours and any offer conditions before filming.
`;
}

async function poster({ displayName, matches, total }: Sample, today: string) {
  const ink = "#0c302b";
  const cream = "#fcf3e6";
  const coral = "#ff725d";
  const image = new ImageResponse(
    <div style={{
      display: "flex", flexDirection: "column", width: "100%", height: "100%",
      padding: "72px", backgroundColor: ink, color: cream, fontFamily: "Plus Jakarta Sans", fontWeight: 700,
    }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 35 }}>
        <span style={{ fontFamily: "Bricolage Grotesque", color: coral, fontSize: 52 }}>{BRAND_NAME}</span>
        <span>THE £5 PINT CHALLENGE</span>
      </div>
      <div style={{ display: "flex", marginTop: 58, fontSize: 43 }}>In and around</div>
      <div style={{ display: "flex", fontFamily: "Bricolage Grotesque", fontSize: 132, letterSpacing: -7, lineHeight: 1.04 }}>{displayName}</div>
      <div style={{
        display: "flex", flexDirection: "column", backgroundColor: cream, color: ink, marginTop: 54,
        padding: "36px 52px 50px", borderRadius: 42,
      }}>
        <div style={{ display: "flex", alignItems: "baseline", lineHeight: 1 }}>
          <span style={{ fontSize: total > 99 ? 156 : 220, letterSpacing: -8 }}>{matches}</span>
          <span style={{ fontSize: total > 99 ? 56 : 76, marginLeft: 32 }}>of {total} pubs</span>
        </div>
        <div style={{ display: "flex", fontSize: 62, letterSpacing: -2 }}>listed a pint under £5</div>
        <div style={{ display: "flex", borderTop: "3px dashed #a6b1a8", paddingTop: 32, marginTop: 34, fontSize: 34 }}>
          30 days to {today}
        </div>
      </div>
      <div style={{ display: "flex", marginTop: 62, fontSize: 58, letterSpacing: -2, color: coral }}>What does your local charge?</div>
      <div style={{ display: "flex", fontSize: 35, marginTop: 18 }}>Prices can change. Check the board.</div>
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: "auto", fontSize: 38 }}>
        <span>{new URL(PRODUCTION_SITE_ORIGIN).host}</span>
        <span>18+</span>
      </div>
    </div>,
    {
      width: 1080, height: 1350,
      fonts: [
        { name: "Bricolage Grotesque", data: await readFile("public/fonts/BricolageGrotesque-Bold.ttf"), weight: 700 },
        { name: "Plus Jakarta Sans", data: await readFile("public/fonts/PlusJakartaSans-Bold.ttf"), weight: 700 },
      ],
    },
  );
  return new Uint8Array(await image.arrayBuffer());
}

async function main() {
  if (process.argv.length > 2) throw new Error("Run npm run growth:fiver with no arguments.");
  const now = Date.now();
  const asOf = londonDayKey(now);
  const today = formatObservedDate(new Date(asOf));
  const regions = await loadRegionalPubPints({ days: WINDOW_DAYS, now });
  if (!regions) throw new Error("Regional price data unavailable. Hold the campaign.");
  const samples = AREAS.map((city) => {
    const region = regions.find((row) => row.city === city);
    if (!region) throw new Error(`No recent prices for ${city}. Hold the campaign.`);
    return sample(region);
  });
  const images = await Promise.all(samples.map(async (row) => ({
    city: row.city, image: await poster(row, today),
  })));
  const report = [
    `# £5 Pint Challenge · private draft · ${today}`,
    "Refresh each week with `npm run growth:fiver`. Keep the date and sample size with each graphic.",
    ...samples.map((row) => brief(row, today)),
  ].join("\n\n");
  await mkdir("artifacts", { recursive: true });
  const directory = await mkdtemp(join("artifacts", `fiver-${asOf}-`));
  for (const { city, image } of images) {
    await writeFile(join(directory, `${city}.png`), image);
  }
  await writeFile(join(directory, "brief.md"), report);
  console.log(directory);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Could not prepare the campaign.");
  process.exitCode = 1;
});
