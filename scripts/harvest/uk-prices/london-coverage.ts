import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { isPintServingField } from "@/lib/comparablePint.mjs";
import {
  cheapestComparablePint,
  deduplicatePriceObservations,
  londonPriceChannel,
  readLondonPricePage,
  type LondonPriceObservation,
} from "@/lib/harvest/londonPriceCoverage";
import { hasRecordedHarvestPermission, isHarvestableOperatorUrl } from "@/lib/harvest/sourcePolicy";
import { foodMenuUrlsFrom, htmlLinks } from "@/lib/harvest/ukFoodCrawl";
import { menuLinkCandidates, pageNamesAnotherBranch, pageText, type PrintedPriceEvidence } from "@/lib/harvest/ukPriceCrawl";
import { judgeUkPriceCandidate } from "@/lib/harvest/ukPriceJudgment.server";
import { decisionFromJudgment } from "@/lib/harvest/ukPriceJudgmentPolicy";
import { judgeSamePubPair, snippetFromVenueGroup } from "@/lib/samePubIdentity";
import { normalizeVenueIdentityName } from "../../lib/venueCanonicalization.mjs";
import { canonicalPostcode, contactLinkCandidates, pageBindsPub } from "./exaSites.mjs";
import { coverageFetcher, isMissingPage, termsRestrictCollection } from "./londonCoverageFetch";
import { readCoverageInputs, type Target } from "./londonCoverageRoster";

const { values } = parseArgs({ options: {
  out: { type: "string" }, "exclude-hosts": { type: "string" }, "judgment-budget": { type: "string", default: "20" },
} });
if (!values.out || !values["exclude-hosts"]) throw new Error("Supply --out and --exclude-hosts.");
const out = resolve(values.out);
if (out === resolve("public") || out.startsWith(resolve("public") + "/")) throw new Error("Use a dry-run output directory outside public.");
const requestedJudgments = Number(values["judgment-budget"]);
if (!Number.isSafeInteger(requestedJudgments) || requestedJudgments < 0 || requestedJudgments > 30) throw new Error("The judgment budget must be from 0 to 30.");
const maxJudgments = process.env.TYPESAFE_API_KEY?.trim() ? requestedJudgments : 0;

const excludedHosts = new Set(readFileSync(values["exclude-hosts"], "utf8").split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
const { targets, known, boroughBaseline } = readCoverageInputs(excludedHosts);
const candidate = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const read = coverageFetcher();
const judgments = { attempted: 0, failed: 0, accepted: 0, venue: 0, extraction: 0 };
const metadata: { candidate: string; startedAt: string } = { candidate, startedAt: new Date().toISOString() };

type Outcome = "priced" | "no-price" | "fetch-blocked" | "ambiguous" | "app-only";
type VenueResult = {
  target: Target;
  outcome: Outcome;
  reason: string | null;
  pages: Array<{ url: string; outcome: string; checkedAt: string }>;
  rows: LondonPriceObservation[];
};

const isAppOnly = (host: string) => host === "jdwetherspoon.com" || host === "wetherspoon.com";

function priceName(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function bindingFor(target: Target) {
  const street = target.address.replace(/^(\d[\d–-]*),\s*/, "$1 ").split(",")[0]?.trim();
  const streetAddress = street && /^\d+(?:[–-]\d+)?\s/.test(street) ? street : null;
  return { postcode: canonicalPostcode(target.postcode), streetAddress };
}

function sameSiteLinks(html: string, pageUrl: string): URL[] {
  const host = new URL(pageUrl).hostname.replace(/^www\./, "");
  return htmlLinks(html).flatMap((raw) => {
    try {
      const url = new URL(raw, pageUrl);
      url.hash = "";
      return /^https?:$/.test(url.protocol) && !url.port && url.hostname.replace(/^www\./, "") === host ? [url] : [];
    } catch {
      return [];
    }
  });
}

async function venueMatches(target: Target, body: string, pageUrl: string) {
  const binding = bindingFor(target);
  if (!pageBindsPub(body, binding)) return false;
  const name = normalizeVenueIdentityName(target.name);
  const text = normalizeVenueIdentityName(pageText(body, false, "html"));
  if (name && ` ${text} `.includes(` ${name} `)) return true;
  const printedName = /<(?:h1|title)\b[^>]*>([^<]+)</i.exec(body)?.[1]?.trim();
  const printedTokens = normalizeVenueIdentityName(printedName ?? "").split(" ");
  const { streetAddress } = binding;
  if (!printedName || !streetAddress || !pageBindsPub(body, { postcode: null, streetAddress }) ||
      !name?.split(" ").some((word) => word.length > 3 && printedTokens.includes(word)) ||
      judgments.attempted >= maxJudgments) return false;
  judgments.attempted += 1;
  judgments.venue += 1;
  const result = await judgeSamePubPair({
    a: snippetFromVenueGroup({ name: target.name, address: target.address, website: target.url }),
    b: snippetFromVenueGroup({ name: printedName, address: target.address, website: pageUrl }),
    distanceMetres: 0,
  });
  if (!result) judgments.failed += 1;
  if (result?.band === "merge") judgments.accepted += 1;
  return result?.band === "merge";
}

async function extract(target: Target, body: string, format: "html" | "text", url: string, checkedAt: string) {
  const text = pageText(body, false, format);
  const priceDate = /\bprices?\s+(?:correct\s+)?as (?:at|of)\s+(\d{1,2}\s+[a-z]+\s+20\d{2})\b/i.exec(text)?.[1];
  const dateMs = priceDate ? Date.parse(priceDate + " UTC") : NaN;
  const observedAt = Number.isFinite(dateMs) && dateMs <= Date.parse(checkedAt)
    ? new Date(dateMs).toISOString().slice(0, 10) : null;
  const title = format === "html" ? /<title\b[^>]*>[\s\S]*?<\/title>/i.exec(body)?.[0] ?? "" : "";
  const context = { venueId: target.venueId, sourceUrl: url, channel: londonPriceChannel(title, format, url), checkedAt, observedAt };
  const candidates = new Map<number, PrintedPriceEvidence>();
  const rows = readLondonPricePage(body, format, context, (evidence) => {
    if (evidence.admission.kind === "unclassified" && evidence.admission.allowUkContext && evidence.printedLabel.length >= 4) {
      candidates.set(evidence.raw.at, evidence);
    }
    return undefined;
  });
  const categories = new Map<number, string>();
  for (const evidence of [...candidates.values()].slice(0, 2)) {
    if (judgments.attempted >= maxJudgments) break;
    judgments.attempted += 1;
    judgments.extraction += 1;
    const { raw } = evidence;
    const result = await judgeUkPriceCandidate({
      pubName: target.name, pageUrl: url, priceText: raw.verbatim, snippet: raw.snippet,
    });
    if (!result) {
      judgments.failed += 1;
      continue;
    }
    const decision = decisionFromJudgment(result, raw.priceGbp);
    if (decision.outcome !== "publish" || !decision.category) continue;
    judgments.accepted += 1;
    categories.set(raw.at, decision.category);
  }
  return categories.size ? readLondonPricePage(body, format, context, (evidence) => categories.get(evidence.raw.at)) : rows;
}

async function inspect(target: Target): Promise<VenueResult> {
  const pages: VenueResult["pages"] = [];
  const result = (outcome: Outcome, reason: string | null, rows: LondonPriceObservation[] = []): VenueResult =>
    ({ target, outcome, reason, pages, rows });
  if (isAppOnly(target.host)) return result("app-only", "The public Wetherspoon source records app and QR ordering.");
  if (!isHarvestableOperatorUrl(target.url)) return result("fetch-blocked", "Source policy refuses this host.");

  const fetched = new Set<string>();
  let blocked = false;
  async function readPage(url: string) {
    fetched.add(url);
    try {
      const page = await read(url, target);
      fetched.add(page.finalUrl);
      const checkedAt = new Date().toISOString();
      pages.push({ url: page.finalUrl, checkedAt, outcome: page.body ? "read" : "no-text-layer" });
      return { ...page, checkedAt };
    } catch (error) {
      const missing = isMissingPage(error);
      blocked ||= !missing;
      pages.push({ url, checkedAt: new Date().toISOString(), outcome: missing ? "missing" : error instanceof Error ? error.message : "Request failed." });
      return null;
    }
  }

  const home = await readPage(target.url);
  if (!home?.body || home.format !== "html") return result(blocked ? "fetch-blocked" : "no-price", "No readable official landing page.");
  const links = sameSiteLinks(home.body, home.finalUrl);
  // Read linked terms pages before extracting prices, including sites with recorded permission.
  const isTermsPage = (url: URL) => /\b(?:terms|website-usage)\b/i.test(url.pathname);
  const isLegalIndex = (url: URL) => /\/legals?(?:\.html?)?\/?$/i.test(url.pathname);
  const termsUrls = new Set(links.filter((url) => isTermsPage(url) || isLegalIndex(url)).map((url) => url.href));
  for (const termsUrl of termsUrls) {
    const terms = await readPage(termsUrl);
    if (!terms?.body || termsRestrictCollection(terms.body, terms.format)) {
      return result("fetch-blocked", "The publisher restricts collection or its linked terms were unreadable.");
    }
    // Some operators put website terms one link beyond the legal index.
    // Only follow terms links there. The set also deduplicates fragment links.
    if (terms.format === "html" && isLegalIndex(new URL(termsUrl))) {
      for (const link of sameSiteLinks(terms.body, terms.finalUrl)) {
        if (isTermsPage(link) && !isLegalIndex(link) && !fetched.has(link.href)) termsUrls.add(link.href);
      }
    }
  }
  const branch = { name: target.name, website: target.url, address: target.address };
  const safeBranch = (url: string) => !pageNamesAnotherBranch(url, branch);
  const matchesContactPage = async () => {
    if (target.chain) return false;
    const contact = contactLinkCandidates(home.body, home.finalUrl, 1)[0];
    if (!contact || fetched.has(contact)) return false;
    const page = await readPage(contact);
    return Boolean(page?.body && await venueMatches(target, page.body, page.finalUrl));
  };
  const matched = safeBranch(home.finalUrl) && await venueMatches(target, home.body, home.finalUrl);
  if (!matched && !await matchesContactPage()) {
    return result("ambiguous", "The source did not confirm the venue name and address together.");
  }

  const origin = new URL(home.finalUrl).origin;
  const sameOrigin = (url: string) => new URL(url).origin === origin;
  const branchRoot = new URL(home.finalUrl).pathname.replace(/\/$/, "");
  const menuLink = (url: string) => safeBranch(url) && sameOrigin(url) &&
    (!target.chain || (branchRoot.length > 1 && new URL(url).pathname.startsWith(branchRoot + "/")));
  const priority = (url: string) => {
    const path = new URL(url).pathname;
    return /drink|beer|draught/i.test(path) && !/garden|gallery/i.test(path) ? 0 : /menu|happy-hour|online-ordering/i.test(path) ? 1 : 2;
  };
  const pending = new Set<string>();
  function discover(body: string, sourceUrl: string) {
    const links = sameSiteLinks(body, sourceUrl);
    const menuUrls = [
      ...menuLinkCandidates(body, sourceUrl, 18),
      ...foodMenuUrlsFrom(links.map((url) => url.href), sourceUrl, 6),
      ...links.filter((url) => /\b(?:happy-hour|online-ordering|drinks-menu|our-menus)\b/i.test(url.pathname)).map((url) => url.href),
    ];
    for (const url of menuUrls) if (!fetched.has(url) && menuLink(url)) pending.add(url);
  }
  discover(home.body, home.finalUrl);
  const rows = await extract(target, home.body, home.format, home.finalUrl, home.checkedAt);
  for (let readCount = 0; readCount < 4 && !blocked && pending.size > 0; readCount += 1) {
    const [url] = [...pending].sort((a, b) => priority(a) - priority(b));
    if (!url) break;
    pending.delete(url);
    if (fetched.has(url)) continue;
    const doc = await readPage(url);
    if (!doc?.body || !menuLink(doc.finalUrl)) continue;
    rows.push(...await extract(target, doc.body, doc.format, doc.finalUrl, doc.checkedAt));
    if (doc.format === "html") discover(doc.body, doc.finalUrl);
  }
  const observations = deduplicatePriceObservations(rows);
  if (observations.length) return result("priced", null, observations);
  if (blocked) return result("fetch-blocked", "A source refused the request or could not be read.");
  const reason = hasRecordedHarvestPermission(home.finalUrl) ? "No attributable price in the documents read." : "No attributable price in public documents.";
  return result("no-price", reason);
}

const knownVenueIds = new Set(known.map((row) => row.venueId));
const knownQuotes = new Set(known.flatMap((row) => row.drinkLabel ? [JSON.stringify([
  row.venueId, row.category, priceName(row.drinkLabel), Math.round(row.priceGbp * 100),
  isPintServingField(row.servingSize) ? "pint" : row.servingSize?.toLowerCase() ?? null,
])] : []));
const isKnown = (row: LondonPriceObservation) => row.kind === "drink" && !row.offer && row.channel === "in-pub" &&
  knownQuotes.has(JSON.stringify([row.venueId, row.category, priceName(row.item), row.pricePence,
    isPintServingField(row.serving) ? "pint" : row.serving]));

function summarise(results: VenueResult[]) {
  const rows = results.flatMap((result) => result.rows);
  const withRows = results.filter((result) => result.rows.length > 0);
  const alreadyKnownQuotes = rows.filter(isKnown).length;
  const statedAges = rows.flatMap((row) => row.observedAt
    ? [Math.floor((Date.parse(row.checkedAt) - Date.parse(row.observedAt)) / 86_400_000)] : []);
  return {
    attempted: results.length,
    withPricedMenu: withRows.length,
    withComparablePint: withRows.filter((result) => cheapestComparablePint(result.rows)).length,
    newlyPricedVenues: withRows.filter((result) => !knownVenueIds.has(result.target.venueId)).length,
    alreadyKnownPricedVenues: withRows.filter((result) => knownVenueIds.has(result.target.venueId)).length,
    candidateQuotes: rows.length,
    alreadyKnownQuotes,
    candidateQuotesWithoutExactMatch: rows.length - alreadyKnownQuotes,
    food: rows.filter((row) => row.kind === "food" && !row.offer).length,
    drinks: rows.filter((row) => row.kind === "drink" && !row.offer).length,
    deals: rows.filter((row) => row.offer).length,
    unknownObservedAt: rows.filter((row) => !row.observedAt).length,
    oldestSourceAgeDays: statedAges.length ? Math.max(...statedAges) : null,
    noPrice: results.filter((result) => result.outcome === "no-price").length,
    blocked: results.filter((result) => result.outcome === "fetch-blocked").length,
    ambiguous: results.filter((result) => result.outcome === "ambiguous").length,
    appOnly: results.filter((result) => result.outcome === "app-only").length,
  };
}

function breakdown(results: VenueResult[], key: "borough" | "host") {
  return Object.fromEntries([...new Set(results.map((row) => row.target[key]))].sort().map((group) =>
    [group, summarise(results.filter((row) => row.target[key] === group))],
  ));
}

async function main() {
  mkdirSync(out, { recursive: true });
  const write = (name: string, value: unknown) => writeFileSync(join(out, name), JSON.stringify(value, null, 2) + "\n");
  write("roster.json", { ...metadata, targets });
  const results: VenueResult[] = [];
  const byHost = new Map<string, Target[]>();
  for (const target of targets) byHost.set(target.host, [...(byHost.get(target.host) ?? []), target]);
  const pending = [...byHost.values()];
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let group = pending.shift(); group; group = pending.shift()) {
      for (const target of group) {
        results.push(await inspect(target));
        process.stdout.write(`Coverage checks completed for ${results.length}/100 venues.\n`);
      }
    }
  }));
  results.sort((a, b) => targets.indexOf(a.target) - targets.indexOf(b.target));
  write("dry-run.json", { ...metadata, results });
  const gap = {
    ...metadata,
    completedAt: new Date().toISOString(),
    judgments,
    overall: summarise(results),
    byBorough: breakdown(results, "borough"),
    bySource: breakdown(results, "host"),
    boroughBaseline,
  };
  write("gap-report.json", gap);
  process.stdout.write(JSON.stringify(gap.overall) + "\n");
}
void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
