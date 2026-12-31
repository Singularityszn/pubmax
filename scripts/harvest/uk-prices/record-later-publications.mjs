#!/usr/bin/env node
// Record the rows a crawl appended to data/uk_prices/site_harvest.jsonl as
// later publications in data/uk_prices/site_harvest_reconciliation.json.
//
//   npm run harvest:uk-record-publications -- --reader "<how the rows were read>"
//   npm run harvest:uk-record-publications -- --dry-run
//
// Recording and saved-text replay have different ledger and evidence rules.
// docs/UK_PRICE_HARVEST.md#record-or-replay-captured-prices owns those contracts.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

import { expandUkPriceBundleRows } from "../../../lib/ukPriceBundleStorage.ts";
import { createRobotsChecker } from "../../../lib/harvest/robots.ts";
import { harvestRedirectLanding, isHarvestableOperatorUrl } from "../../../lib/harvest/sourcePolicy.ts";
import { loadCuratedUkBaseOwners, parseSiteHarvestLedgerText, siteHarvestLedgerCollectKey } from "../../../lib/siteHarvestLedgerCore.ts";
import { categoryFor, findUkPriceCandidates, hasFoodWords, readVenueDrinkPrices } from "../../../lib/harvest/ukPriceCrawl.ts";
import { COFFEE_PILOT_NAMED_DRINKS } from "../../../lib/coffeePricePilot.ts";
import { addSiteHarvestRows, basePubs, curatedOwners, reconcilePrintedMenuReadings, regionHarvestBundleRowTest, regionHarvestRows, siteHarvestContext } from "../../build_uk_price_bundle.mjs";
import { bundleRowSupersedes, isCategoryQuarantined, isValidUkPriceBundleRow, ukPriceBundleCollectKey, ukPriceBundleStorageRow } from "../../../lib/ukPriceBundle.ts";
import { readPdfText } from "../../../lib/harvest/pdfText.ts";
import { ukPriceAuditTime } from "../../lib/ukPriceAuditTime.mjs";

const ROOT = process.cwd();
const LEDGER_PATH = path.join(ROOT, "data/uk_prices/site_harvest.jsonl");
const LIVE_LEDGER_PATH = path.join(ROOT, "data-harvest/uk_prices/rows.jsonl");
const REPORT_PATH = path.join(ROOT, "data/uk_prices/site_harvest_reconciliation.json");
const BUNDLE_ROWS = path.join(ROOT, "public/data/uk_prices/rows.json");
const EVIDENCE_DIR = "data/uk_prices/later_publications";
const USER_AGENT = "PUBMAXXHarvest/1.0 (+https://pubmaxxing.com; hello@pubmaxxing.com)";

function option(name, fallback) {
  const at = process.argv.indexOf(name);
  if (at === -1) return fallback;
  const value = process.argv[at + 1];
  return value && !value.startsWith("--") ? value : fallback;
}

const DRY_RUN = process.argv.includes("--dry-run");
const READER = option("--reader", "scripts/harvest/uk-prices/run.mjs (shared ukPriceCrawl rules, live robots)");

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function rowIdentitySha256(row) {
  const canonical = Object.fromEntries(Object.entries(row).sort(([a], [b]) => a.localeCompare(b)));
  return sha256(JSON.stringify(canonical));
}

function identitySetSha256(rows) {
  return sha256(`${rows.map(rowIdentitySha256).sort().join("\n")}\n`);
}

function ledgerState(lines) {
  const text = `${lines.join("\n")}\n`;
  const rows = parseSiteHarvestLedgerText(text);
  return { sha256: sha256(text), rowCount: rows.length, rowIdentitySetSha256: identitySetSha256(rows) };
}

function slugOf(url, observedAt) {
  const parsed = new URL(url);
  const slug = `${parsed.hostname.replace(/^www\./, "")}${parsed.pathname}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 120);
  return `${observedAt.slice(0, 10)}-${slug}`;
}

function pageWords(body) {
  return body
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&pound;|&#163;/gi, "£")
    .replace(/\s+/g, " ")
    .trim();
}

/** Two spellings of one page: `https://a.example` and `https://a.example/`. */
function sameResource(a, b) {
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return a === b;
  }
}

function discardBody(response) {
  response.body?.cancel().catch(() => {});
}

function capturedSectionCategory(heading) {
  if (/^(?:food|starters|mains|desserts)$/i.test(heading)) return undefined;
  return /^(?:tea & coffee|coffee)$/i.test(heading) ? "coffee"
    : /^winter\s+coolers$/i.test(heading) ? "soft-drink"
    : /^mindful\s+blends$/i.test(heading) ? "alcohol-free"
    : /^(?:spirits)$/i.test(heading) ? "other"
    : /spritz|cocktail/i.test(heading) ? (/non-alcoholic/i.test(heading) ? "alcohol-free" : "cocktail")
    : /beer|cider/i.test(heading) ? "beer"
    : /^wines?$/i.test(heading) ? "wine"
    : /^soft drinks?$/i.test(heading) ? "soft-drink"
    : categoryFor(heading, 0);
}

function capturedServingSize(measureOnly, firstLine, label, heading) {
  const measure = measureOnly ?? /^\s*\(?\s*(\d{2,4}\s*ml|bottles?|cans?|pints?|half(?: pint)?)\s*\)?$/i.exec(firstLine.slice(label.length));
  return measure?.[1]?.replace(/(\d)\s+ml/i, "$1ml").toLowerCase().replace(/^(bottle|can|pint)s$/, "$1")
    ?? (/bottled/i.test(heading) ? "bottle" : undefined);
}

const CLEAN_TITLE = /^[\p{L}\p{N}][\p{L}\p{N}'’&. ]*$/u;
const SIZE_WORD = /^(?:small|large|regular|single|double|glass|bottle|pint|half|carafe|jug)$/i;
const ZERO_STRENGTH_TITLE = /\b0(?:\.0+)?\s*%|\b0\.0\b|\bAF\b|alcohol[- ]free|non[- ]alcoholic/i;

/**
 * A word that ends an ingredient phrase when it sits just before an item's
 * first comma: the spirit or mixer the drink is made of. A title ending in
 * one of these is not a title at all, so the phrase is stripped and the words
 * before it are read instead.
 */
const TITLE_INGREDIENT_ANCHOR =
  /^(?:gin|vodka|rum|whisky|whiskey|bourbon|tequila|mezcal|prosecco|campari|aperol|vermouth|liqueur|amaretto|brandy|cognac|schnapps|absinthe|sambuca|soda|tonic|lemonade|cola|juice|grenadine|bitters|syrup|wine|beer|lager|ale|stout|cider|champagne|port|sherry|malibu|baileys?|pimm'?s?|disaronno|kahl[uú]a|cointreau|midori|curacao|grappa|pisco|ouzo|pastis|limoncello|advocaat|drambuie|chartreuse|benedictine|chambord|frangelico|j[aä]germeister|cream|milk|honey)\.?$/i;

/**
 * A word that ends a printed drink NAME. Where the word before an ingredient
 * phrase is one of these ("Moscow Mule Smirnoff Vodka"), the name ends there
 * and everything after it is the first ingredient.
 */
const TITLE_TAIL_WORD =
  /^(?:mule|fizz|collins|punch|julep|smash|sour|cooler|rickey|buck|cobbler|swizzle|toddy|flip|fix|gimlet|sidecar|sazerac|hurricane|sangria|bellini|sling|caprioska|caipiroska|moctail|mocktail|slush|float|shake|milkshake|smoothie|refresher|coolerade|limeade|arnold palmer|michelada|shandy|radler|kolash|spritzer|press[eé]|limonana|agua fresca)$/i;

/**
 * The title of a menu item whose name and ingredients share one line, read as
 * the words before its first comma. "Pomegranate gi Fizz Plymouth Gin,
 * Elderflower, ..." prints its name run into its first ingredient, so the
 * trailing ingredient phrase is stripped: the phrase ends at the last word,
 * an ingredient anchor, and runs back over capitalised words, stopping at a
 * drink-name word ("Martini"), a lowercase word ("Fizz" after "gi"), or the
 * start of the line. When the whole line is ingredient words the line names
 * nothing and the answer is empty, so a name like "Pomegranate gi Fizz
 * Plymouth Gin" can never be published.
 */
function leadingTitleBeforeList(tail) {
  const head = tail.slice(0, tail.indexOf(",")).trim();
  const words = head.split(" ");
  if (words.length < 2 || !TITLE_INGREDIENT_ANCHOR.test(words.at(-1) ?? "")) return "";
  let start = words.length - 1;
  while (start > 0) {
    const word = words[start - 1];
    if (!/^[\p{Lu}&]/u.test(word)) break;
    if (categoryFor(word, word.length) === "cocktail" || TITLE_TAIL_WORD.test(word)) break;
    const before = words[start - 2];
    if (before !== undefined && /^[\p{Ll}]/u.test(before)) break;
    start -= 1;
  }
  // Boundary evidence: in these captures the first ingredient sat on the
  // title line, so the stripped run starts on a capitalised word and the
  // title it leaves ends on one. A lowercase join ("London dry gin, lemon,
  // soda") is an ingredient run with no title, so the line names nothing.
  if (start === 0
    || !/^[\p{Lu}&]/u.test(words[start - 1] ?? "")
    || !/^[\p{Lu}&]/u.test(words[start] ?? "")) return "";
  return words.slice(0, start).join(" ").trim();
}

/**
 * The title a menu prints just before its price: the text on the price's own
 * line, or, in flattened capture text, the words after the previous drink's
 * calorie note. It is kept only when it is plainly a title. A comma marks an
 * ingredient list, which an extract keeps when it drops the real name, so the
 * title is the words before the first comma with any trailing ingredient
 * phrase removed. A bare size word or a trailing one-letter serving marker is
 * not a title either.
 */
function titleBeforePrice(priceLine) {
  const tail = (priceLine.split(/\(?\b\d+\s?kcal\)?/i).at(-1) ?? "")
    .replace(/\.{2,}/g, " ").replace(/\s+/g, " ").trim();
  if (!tail) return "";
  const head = tail.includes(",") ? leadingTitleBeforeList(tail) : tail;
  if (!head || head.length > 40 || !CLEAN_TITLE.test(head)) return "";
  const words = head.split(" ");
  if (words.length > 6 || SIZE_WORD.test(head) || /^\p{L}$/u.test(words.at(-1) ?? "")) return "";
  return head;
}

/**
 * Two-column PDF extraction can detach headings and serving labels. Refuse
 * ambiguous fallback titles rather than assign a column price to the wrong
 * serving or file an alcoholic drink under a soft-drink heading.
 */
function titleBeforePriceFor(priceLine, category, followedByPrice) {
  if (followedByPrice) return "";
  const title = titleBeforePrice(priceLine);
  if (!title) return "";
  const own = categoryFor(title, title.length);
  const softSection = category === "alcohol-free" || category === "soft-drink";
  if (softSection && own && !["soft-drink", "alcohol-free", "coffee"].includes(own) && !ZERO_STRENGTH_TITLE.test(title)) return "";
  return title;
}

function readCapturedPriceRow(item, price, names, category, heading, previousLabel, followedByPrice = false) {
  const itemLines = item.split("\n").map((line) => line.trim());
  const firstLine = itemLines[0] ?? "";
  const priceLine = itemLines.at(-1)?.replace(/[.\s]+$/, "") ?? "";
  if (readVenueDrinkPrices(`${item} ${price.verbatim}`).drops.includes("offer-not-a-menu-price")) {
    return { reason: "offer-not-a-menu-price" };
  }
  const endingName = names.find((name) => priceLine.toLowerCase().endsWith(name.toLowerCase())
    && !/[\p{L}\p{N}]/u.test(priceLine.charAt(priceLine.length - name.length - 1)));
  const named = itemLines.length === 1 && names.find((name) => firstLine.toLowerCase().startsWith(name.toLowerCase())
    && !/[\p{L}\p{N}]/u.test(firstLine.charAt(name.length)));
  const coffee = category === "coffee" && COFFEE_PILOT_NAMED_DRINKS.find((name) =>
    firstLine.toLowerCase().endsWith(name));
  const measureOnly = /^\(?\s*(\d{2,4}\s*ml|bottles?|cans?|pints?|half(?: pint)?)\s*\)?$/i.exec(priceLine);
  const found = measureOnly ? previousLabel
    : category === "coffee" && !/[,£]/.test(priceLine) && /\p{L}/u.test(priceLine) ? priceLine
    : endingName ? priceLine.slice(-endingName.length)
    : named ? firstLine.slice(0, named.length)
    : coffee ? firstLine.slice(-coffee.length) : "";
  const label = found || titleBeforePriceFor(priceLine, category, followedByPrice);
  if (!label) return { reason: "no-clean-title-before-price" };
  if (/^(?:all|premium cocktails)$/i.test(label)) return { reason: "label-is-a-menu-annotation" };
  // A clean title under a drinks heading can still be a dish: "Garlic bread
  // £6.50" reads as plainly as a cocktail. A name with a food word is dropped
  // rather than published as a drink.
  if (hasFoodWords(label)) return { reason: "food-word-in-title" };
  const servingSize = capturedServingSize(measureOnly, firstLine, label, heading);
  const ownCategory = categoryFor(label, label.length);
  const drinkCategory = category === "alcohol-free" || category === "soft-drink" ? category
    : ZERO_STRENGTH_TITLE.test(label) ? "alcohol-free"
    : category === "coffee" && /\b(?:tea|chai|hot chocolate)\b/i.test(label) ? "other"
    : ownCategory ?? category;
  if ((drinkCategory === "beer" || drinkCategory === "wine") && !servingSize) {
    return { reason: "no-serving-measure-stated" };
  }
  return {
    row: {
      drinkLabel: label,
      category: drinkCategory,
      priceGbp: price.priceGbp,
      ...(servingSize ? { servingSize } : {}),
    },
  };
}

export function readCapturedSectionPrices(text, candidateNames = [], omissions) {
  text = text.replace(/^[^\n£]+$/gm, (line) => {
    const compact = line.replace(/\s+/g, "").toLowerCase();
    if (/^cocktails(?:at.+)?$/.test(compact)) return "Cocktails";
    if (["sparkling&champagne", "white", "red", "rosé"].includes(compact)) return "Wine";
    if (compact === "no&low") return "Alcohol-Free";
    if (compact === "margaritas") return "Cocktails";
    return line;
  });
  const headings = /(?:^|\n)[ \t]*(Tea & Coffee|Coffee|Cocktails?|Winter Cocktails|Spritz(?:es)?|Non-Alcoholic Spritzes|Alcohol[- ]Free|Soft Drinks?|Bottled Beers?(?:[ /&]+Ciders?)?|Beers?|Wines?|Spirits|Gin|Vodka|Rum|Whisk(?:y|ey)|Shots?|Food|Starters|Mains|Desserts)(?=[ \t]*(?:\n|$))|\b(Tea & Coffee|Winter Cocktails|Winter Spritzes|Winter\s+Coolers|Mindful\s+Blends|Non-Alcoholic Spritzes|Cocktails|Food|Starters|Mains|Desserts)\b|(?<=\bMenu )Spritz\b/gi;
  const sections = [...text.matchAll(headings)];
  const names = [...new Set([...candidateNames, ...COFFEE_PILOT_NAMED_DRINKS])]
    .filter((name) => typeof name === "string" && name.trim())
    .sort((a, b) => b.length - a.length);
  const rows = [];
  const dropped = [];
  const covered = new Set();
  for (const [index, match] of sections.entries()) {
    const heading = match[0].trim();
    const category = capturedSectionCategory(heading);
    if (!category) continue;
    const start = match.index + match[0].length;
    const body = text.slice(start, sections[index + 1]?.index);
    const prices = findUkPriceCandidates(body);
    let from = 0;
    let previousLabel;
    for (const price of prices) {
      covered.add(start + price.at);
      const item = body.slice(from, price.at).trim();
      from = price.at + price.verbatim.length;
      const followedByPrice = /^[ \t/|-]*£/.test(body.slice(from));
      const outcome = readCapturedPriceRow(item, price, names, category, heading, previousLabel, followedByPrice);
      if (outcome.row) rows.push(outcome.row);
      else if (omissions) {
        dropped.push({
          at: start + price.at, priceGbp: price.priceGbp, verbatim: price.verbatim,
          section: heading, reason: outcome.reason,
        });
      }
      previousLabel = outcome.row?.drinkLabel;
    }
  }
  if (omissions) {
    for (const price of findUkPriceCandidates(text)) {
      if (covered.has(price.at)) continue;
      dropped.push({
        at: price.at, priceGbp: price.priceGbp, verbatim: price.verbatim,
        section: null, reason: "outside-a-drinks-section",
      });
    }
    dropped.sort((a, b) => a.at - b.at);
    for (const { priceGbp, verbatim, section, reason } of dropped) {
      omissions.push({ priceGbp, verbatim, section, reason });
    }
  }
  return rows;
}

function bundleState(bundle) {
  const fromRegionPack = regionHarvestBundleRowTest();
  return { rowCount: bundle.length, siteHarvestRows: bundle.filter((row) => row.lane === "site-harvest" && !fromRegionPack(row)).length };
}

function replaySavedPublications(report, lines, date) {
  const hasLiveLedger = existsSync(LIVE_LEDGER_PATH);
  if (hasLiveLedger && readFileSync(LIVE_LEDGER_PATH, "utf8").trimEnd() !== lines.join("\n")) {
    throw new Error("live and published ledgers differ; refusing saved replay");
  }
  const candidates = readFileSync(option("--candidates", ""), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const publications = report.laterPublications.filter((item) => item.sourceObservedAt.startsWith(date));
  const first = report.laterPublications.indexOf(publications[0]);
  if (first < 0 || first + publications.length !== report.laterPublications.length) {
    throw new Error("saved replay must cover the complete unmerged publication tail");
  }
  if (lines.length > report.laterPublications.at(-1).currentLedger.rowCount) {
    throw new Error("saved replay refuses unrecorded ledger rows; record the crawl before replaying");
  }
  const prefix = first > 0 ? report.laterPublications[first - 1].currentLedger.rowCount
    : report.postReconciliationPublication.currentLedger.rowCount;
  const ordered = lines.slice(0, prefix);
  const previousState = report.laterPublications[first - 1]?.currentLedger
    ?? report.postReconciliationPublication.currentLedger;
  if (ledgerState(ordered).sha256 !== previousState.sha256) throw new Error("recorded ledger prefix has changed");
  const owners = loadCuratedUkBaseOwners();
  const seen = new Set(parseSiteHarvestLedgerText(`${lines.join("\n")}\n`).map((row) => siteHarvestLedgerCollectKey(row, owners)));
  const bundle = expandUkPriceBundleRows(JSON.parse(readFileSync(BUNDLE_ROWS, "utf8")));
  const evidenceWrites = [];
  for (const publication of publications) {
    const file = path.join(ROOT, publication.sourceEvidencePath);
    const saved = JSON.parse(readFileSync(file, "utf8"));
    const template = saved.rows[0];
    const identity = { ...template };
    delete identity.servingSize;
    delete identity.priceColumn;
    const withdrawn = new Set((saved.withdrawnDrinkLabels ?? []).map((name) => name.toLowerCase()));
    const names = [...saved.rows, ...candidates.filter((row) => row.sourceUrl === saved.sourceUrl)]
      .map((row) => row.drinkLabel).filter(Boolean);
    const omissions = [];
    const readings = readCapturedSectionPrices(saved.evidence, names, omissions);
    for (const row of readings) {
      if (!template) throw new Error("saved publication has no venue identity");
      const held = saved.rows.find((existing) => existing.drinkLabel.toLowerCase() === row.drinkLabel.toLowerCase()
        && existing.servingSize === row.servingSize);
      if (held) {
        omissions.push({
          drinkLabel: row.drinkLabel, priceGbp: row.priceGbp, section: null,
          reason: held.priceGbp === row.priceGbp ? "already-published" : "conflicting-price",
        });
        continue;
      }
      const candidate = { ...identity, ...row };
      const key = siteHarvestLedgerCollectKey(candidate, owners);
      if (!key || seen.has(key) || withdrawn.has(row.drinkLabel.toLowerCase())) {
        omissions.push({
          drinkLabel: row.drinkLabel, priceGbp: row.priceGbp, section: null,
          reason: withdrawn.has(row.drinkLabel.toLowerCase()) ? "withdrawn-drink-label"
            : !key ? "no-ledger-collect-key" : "already-in-ledger",
        });
        continue;
      }
      saved.rows.push(candidate);
      seen.add(key);
    }
    saved.pricedFigureOmissions = omissions;
    saved.reader = `${saved.reader.split("; kept only rows whose printed name states their category")[0].split("; saved-text section reader")[0]}; saved-text section reader (explicit drinks headings; comma-line items named by leading title; every omitted priced figure inventoried; no new fetch)`;
    const publishedNames = new Set(saved.rows.map((row) => row.drinkLabel.toLowerCase()));
    saved.followUpOmissions = [...new Set(candidates.filter((row) => row.sourceUrl === saved.sourceUrl)
      .map((row) => row.drinkLabel).filter((name) => !publishedNames.has(name.toLowerCase()) && !withdrawn.has(name.toLowerCase())))];
    const evidenceText = `${JSON.stringify(saved, null, 2)}\n`;
    ordered.push(...saved.rows.map((row) => JSON.stringify(row)));
    publication.sourceEvidenceSha256 = sha256(evidenceText);
    publication.addedRows = saved.rows.length;
    publication.currentLedger = ledgerState(ordered);
    publication.currentBundle = bundleState(bundle);
    evidenceWrites.push([file, evidenceText]);
    console.log(`${publication.sourceUrl}: ${saved.rows.length} rows, ${readings.length} saved-text readings, ${omissions.length} priced omission(s)`);
  }
  if (ordered.join("\n") === lines.join("\n")) {
    reconcileRecordedBundle(report, ordered);
  } else {
    console.log("saved replay staged: rebuild the UK price bundle, then record its reconciliation");
  }
  if (!DRY_RUN) {
    for (const [file, text] of evidenceWrites) writeFileSync(file, text);
    writeFileSync(LEDGER_PATH, `${ordered.join("\n")}\n`);
    if (hasLiveLedger) writeFileSync(LIVE_LEDGER_PATH, `${ordered.join("\n")}\n`);
    writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  }
}

/**
 * The complete menu text when it states a recorded price, or why there is none.
 * `evidenceUrl` is the page that served those words: the landing URL when the
 * source redirected, so a receipt never names a page that did not serve it.
 */
export async function readEvidence(url, rows, robots, fetchImpl = fetch) {
  const readAt = new Date().toISOString();
  if (!isHarvestableOperatorUrl(url)) return { evidence: `not re-read: refused by source policy`, readAt };
  const decision = await robots(url);
  if (!decision.allowed) return { evidence: `not re-read: robots ${decision.reason}`, readAt };
  let words;
  let evidenceUrl = url;
  try {
    const response = await fetchImpl(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(25_000) });
    // The host picks the last hop, so permission is asked again where we landed:
    // the source table first, then that page's own robots rules.
    const landing = harvestRedirectLanding(url, response.url);
    if (landing.outcome === "refused") {
      discardBody(response);
      return { evidence: `not re-read: redirected to ${landing.url}, refused by source policy`, readAt };
    }
    if (landing.outcome === "redirected") {
      const landed = await robots(landing.url);
      if (!landed.allowed) {
        discardBody(response);
        return { evidence: `not re-read: redirected to ${landing.url}, robots ${landed.reason}`, readAt };
      }
    }
    if (!response.ok) return { evidence: `not re-read: HTTP ${response.status}`, readAt };
    if (/pdf/i.test(response.headers.get("content-type") ?? "")) {
      words = await readPdfText(new Uint8Array(await response.arrayBuffer()));
      if (!words) return { evidence: "not re-read as text: PDF has no readable text layer", readAt };
    } else {
      words = pageWords(await response.text());
    }
    evidenceUrl = landing.url;
  } catch (error) {
    return { evidence: `not re-read: ${String(error).slice(0, 120)}`, readAt };
  }
  for (const row of rows) {
    const [pounds, pence] = Number(row.priceGbp).toFixed(2).split(".");
    const figure =
      pence === "00" ? `${pounds}(?:\\.00)?` : pence.endsWith("0") ? `${pounds}\\.${pence[0]}0?` : `${pounds}\\.${pence}`;
    const match = new RegExp(`£\\s?${figure}(?![0-9])`).exec(words);
    if (match) {
      return { evidence: words, evidenceUrl, readAt };
    }
  }
  return { evidence: "re-read: no recorded figure is on the page now", evidenceUrl, readAt };
}

function publicationSiteContext(laneRows, pubs) {
  const snapshotPath = path.join(ROOT, "data/osm/uk/uk_osm_pubs.json");
  const snapshot = existsSync(snapshotPath) ? JSON.parse(readFileSync(snapshotPath, "utf8")) : [];
  const drinksPath = path.join(ROOT, "data/osm/uk/uk_osm_venues_drink.json");
  const drinkVenues = existsSync(drinksPath) ? JSON.parse(readFileSync(drinksPath, "utf8")).venues ?? [] : [];
  const pubRows = Array.isArray(snapshot) ? snapshot : snapshot.pubs ?? [];
  return siteHarvestContext(laneRows, pubs, curatedOwners(pubs), pubRows, drinkVenues);
}

function reconcileRecordedBundle(report, head) {
  const bundleText = readFileSync(BUNDLE_ROWS, "utf8");
  const bundle = expandUkPriceBundleRows(JSON.parse(bundleText));
  const ledger = parseSiteHarvestLedgerText(`${head.join("\n")}\n`);
  const laneRows = [...ledger, ...regionHarvestRows()];
  const pubs = basePubs();
  const aliasPath = path.join(ROOT, "public/data/venue_id_aliases.json");
  const aliases = existsSync(aliasPath) ? JSON.parse(readFileSync(aliasPath, "utf8")).aliases ?? {} : {};
  const identity = (row) => JSON.stringify(Object.fromEntries(Object.entries(ukPriceBundleStorageRow(row)).sort(([a], [b]) => a.localeCompare(b))));
  const selected = new Map();
  const asOf = ukPriceAuditTime(ROOT);
  const boundariesPath = path.join(ROOT, "data/london_boroughs_simplified.json");
  const reportDrops = {};
  addSiteHarvestRows(laneRows, {
    ...publicationSiteContext(laneRows, pubs),
    venueAliases: aliases,
    boundaries: existsSync(boundariesPath) ? JSON.parse(readFileSync(boundariesPath, "utf8")) : null,
    report: reportDrops,
    push: (row) => {
      if (isCategoryQuarantined(row) || !isValidUkPriceBundleRow(row)) return;
      const key = ukPriceBundleCollectKey(row);
      if (bundleRowSupersedes(row, selected.get(key), asOf)) selected.set(key, row);
    },
  });
  reconcilePrintedMenuReadings(selected);
  const ledgerIdentities = new Set([...selected.values()].map(identity));
  const unmatched = bundle.filter((row) => row.lane === "site-harvest" && !ledgerIdentities.delete(identity(row)));
  if (unmatched.length > 0) {
    throw new Error(`site-harvest bundle contains ${unmatched.length} row(s) without a matching ledger identity`);
  }
  if (ledgerIdentities.size > 0) {
    throw new Error("site-harvest bundle is missing a selected ledger identity");
  }
  const currentBundle = bundleState(bundle);
  const currentLedger = ledgerState(head);
  const publicationCount = report.laterPublications.length;
  const withdrawalCount = (report.bundleWithdrawals ?? []).length;
  const reconciliation = report.bundleReconciliations?.at(-1);
  const withdrawal = report.bundleWithdrawals?.at(-1);
  const isCurrentReconciliation = reconciliation?.afterLaterPublications === publicationCount
    && reconciliation?.afterBundleWithdrawals === withdrawalCount;
  const previousBundle = isCurrentReconciliation
    ? reconciliation.currentBundle
    : withdrawal?.afterLaterPublications === publicationCount
      ? withdrawal.currentBundle
      : report.laterPublications.at(-1)?.currentBundle ?? report.postReconciliationPublication.currentBundle;
  if (!isCurrentReconciliation || previousBundle?.rowCount !== currentBundle.rowCount || previousBundle?.siteHarvestRows !== currentBundle.siteHarvestRows
    || (isCurrentReconciliation && (reconciliation.bundleSha256 !== sha256(bundleText)
      || reconciliation.currentLedger?.sha256 !== currentLedger.sha256))) {
    const entry = {
      afterLaterPublications: publicationCount,
      afterBundleWithdrawals: withdrawalCount,
      currentLedger,
      previousBundle,
      currentBundle,
      bundleSha256: sha256(bundleText),
    };
    console.log(`bundle reconciliation: ${previousBundle?.siteHarvestRows ?? "unknown"} -> ${currentBundle.siteHarvestRows} site-harvest rows`);
    if (!DRY_RUN) {
      (report.bundleReconciliations ??= []).push(entry);
    }
    return;
  }
  console.log("later publications: nothing unrecorded");
  return;
}

async function main() {
  const report = JSON.parse(readFileSync(REPORT_PATH, "utf8"));
  const lines = readFileSync(LEDGER_PATH, "utf8").trimEnd().split("\n");
  const replayDate = option("--replay-saved", null);
  if (replayDate) return replaySavedPublications(report, lines, replayDate);
  const recorded = report.laterPublications.at(-1)?.currentLedger.rowCount
    ?? report.postReconciliationPublication.currentLedger.rowCount;
  const head = lines.slice(0, recorded);
  // RULE 1. History is checked unchanged before anything is added to it.
  const lastLedger = report.laterPublications.at(-1)?.currentLedger;
  if (lastLedger && ledgerState(head).sha256 !== lastLedger.sha256) {
    throw new Error("the recorded ledger prefix has changed; refusing to record on a rewritten history");
  }
  const tail = lines.slice(recorded);
  if (tail.length === 0) {
    reconcileRecordedBundle(report, head);
    if (!DRY_RUN) writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  const groups = new Map();
  for (const line of tail) {
    const row = JSON.parse(line);
    const key = `${row.sourceUrl}|${row.observedAt}`;
    const group = groups.get(key) ?? { sourceUrl: row.sourceUrl, observedAt: row.observedAt, lines: [] };
    group.lines.push(line);
    groups.set(key, group);
  }

  const robots = createRobotsChecker();
  const bundle = expandUkPriceBundleRows(JSON.parse(readFileSync(BUNDLE_ROWS, "utf8")));
  const currentBundle = bundleState(bundle);
  const ordered = [...head];
  const publications = [];
  const evidenceWrites = [];
  for (const group of groups.values()) {
    ordered.push(...group.lines);
    const rows = parseSiteHarvestLedgerText(`${group.lines.join("\n")}\n`);
    const { evidence, evidenceUrl, readAt } = await readEvidence(group.sourceUrl, rows, robots);
    const evidencePath = `${EVIDENCE_DIR}/${slugOf(group.sourceUrl, group.observedAt)}.json`;
    const evidenceText = `${JSON.stringify(
      {
        version: 1,
        sourceUrl: group.sourceUrl,
        observedAt: group.observedAt,
        evidence,
        // Named only when the re-read landed on another page than the source.
        ...(evidenceUrl && !sameResource(evidenceUrl, group.sourceUrl) ? { evidenceUrl } : {}),
        evidenceReadAt: readAt,
        reader: READER,
        rows,
      },
      null,
      2,
    )}\n`;
    evidenceWrites.push([path.join(ROOT, evidencePath), evidenceText]);
    publications.push({
      sourceEvidencePath: evidencePath,
      sourceEvidenceSha256: sha256(evidenceText),
      sourceUrl: group.sourceUrl,
      sourceObservedAt: group.observedAt,
      addedRows: rows.length,
      currentLedger: ledgerState(ordered),
      currentBundle,
    });
    console.log(`  ${group.sourceUrl}: ${rows.length} row(s), evidence ${evidence.startsWith("not") || evidence.startsWith("re-read") ? evidence : "excerpt kept"}`);
  }

  console.log(`later publications: ${publications.length} page(s), ${tail.length} row(s)`);
  report.laterPublications.push(...publications);
  reconcileRecordedBundle(report, ordered);
  if (DRY_RUN) return;
  for (const [file, text] of evidenceWrites) writeFileSync(file, text);
  writeFileSync(LEDGER_PATH, `${ordered.join("\n")}\n`);
  writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
