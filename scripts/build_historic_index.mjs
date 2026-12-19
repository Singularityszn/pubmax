// Build the HISTORIC PUBS index the "Historic Pubs" feature reads.
//
// This is a deterministic JOIN of two server-owned files:
//   • public/data/heritage_cache.json      — cited heritage facts grouped by
//     normalised name (trim + lowercase + collapse-spaces). Publication resolves
//     venue identity before runtime retrieval reads these facts by venue id.
//   • public/data/pint_prices_app_dataset.json — the canonical venue rows, from
//     which we recover the stable "venue-…" id via venueGroupingKey +
//     stableVenueIdFromKey (the exact id the map + /api/venue/[id] link by).
//
//
// Provenance contract: we NEVER invent facts. `hook`/`facts` are copied verbatim
// from the cache. `date*` and `listed` are EXTRACTED from the cited fact text by
// regex only — if the text doesn't say it, the field is null.
//
// Date contract: a year in a cited sentence is not automatically the pub's own
// date, so lib/heritageDate.mjs types it (dateValue + datePrecision +
// dateType + dateLabel) and only an age-evidence type reaches `era`, the field
// every "oldest first" ordering and age filter reads. The Captain Kidd was
// sorted among the oldest pubs in London on 1701, the year the pirate it is
// named after was hanged.
//
// Publication and quarantine rules live in:
// docs/rules/scripts-builders-and-publishers.md#the-historic-directory-publishes-through-three-gates-and-each-one-refuses-rather
//
// Determinism: output is sorted (era ascending, nulls last, then name) and
// pretty-printed with a trailing newline, so running twice is byte-identical.
//
// Run once at build/refresh:  node scripts/build_historic_index.mjs

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  describeInternalLanguage,
  internalLanguageFinding,
} from "../lib/heritageLanguageGate.mjs";
import { haversineMeters } from "../lib/greatCircle.mjs";
import { heritagePlaceConflict } from "../lib/heritagePlaceConflict.mjs";
import { classifyHeritageDate } from "../lib/heritageDate.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CACHE_PATH = path.join(ROOT, "public", "data", "heritage_cache.json");
const DATASET_PATH = path.join(ROOT, "public", "data", "pint_prices_app_dataset.json");
const ALIAS_PATH = path.join(ROOT, "public", "data", "venue_id_aliases.json");
const OUT_PATH = path.join(ROOT, "public", "data", "historic_pubs.json");
const REGISTRY_PATH = path.join(ROOT, "data", "freshness_registry.json");

// --- venue id + name matching (mirror of scripts/lib/venueMatch.mjs) ---------
// Kept as a plain mirror so this generator has no TS import gymnastics; the
// logic is identical to venueGroupingKey / stableVenueIdFromKey / the
// normaliseVenueName the app uses to key heritage facts.

function normaliseVenueName(value) {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function venueGroupingKey(row) {
  return [
    normaliseVenueName(row.pub_name),
    normaliseVenueName(row.address),
    Number(row.latitude).toFixed(5),
    Number(row.longitude).toFixed(5),
  ].join("|");
}

function stableVenueIdFromKey(key) {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `venue-${(hash >>> 0).toString(36)}`;
}

function buildVenueNameIndex(dataset) {
  const byName = new Map();
  for (const venue of buildVenueIdIndex(dataset).values()) {
    const name = normaliseVenueName(venue.name);
    const matches = byName.get(name) ?? [];
    matches.push(venue);
    byName.set(name, matches);
  }
  return byName;
}

function normaliseAddress(value) {
  return String(value ?? "").toLowerCase()
    .replace(/['’]/g, "")
    .replace(/\bst\b/g, "street")
    .replace(/\brd\b/g, "road")
    .replace(/\bln\b/g, "lane")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function addressMatches(venue, fact) {
  const address = normaliseAddress(venue.address);
  const text = normaliseAddress(fact.address ?? fact.fact);
  const postcodePattern = /\b[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}\b/gi;
  const postcodes = (value) => [...value.matchAll(postcodePattern)].map((m) => m[0].replace(/\s/g, ""));
  const venuePostcodes = postcodes(address);
  const factPostcodes = postcodes(text);
  if (factPostcodes.length > 0) {
    return venuePostcodes.length === 1 && factPostcodes.length === 1 && venuePostcodes[0] === factPostcodes[0];
  }
  const streetAddress = String(venue.address ?? "").replace(/^(\s*\d+[a-z]?(?:-\d+)?),\s*/i, "$1 ").split(",")[0];
  const street = normaliseAddress(streetAddress).split(/\s+london\b|\s+[a-z]{1,2}\d[a-z\d]?\b/)[0].trim();
  return /^\d+[a-z]?(?: \d+)? /.test(street) &&
    street.split(" ").length >= 3 && ` ${text} `.includes(` ${street} `);
}

function coordinatesMatch(venue, fact) {
  const lat = fact.latitude;
  const lng = fact.longitude;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 ||
      !Number.isFinite(venue.lat) || !Number.isFinite(venue.lng)) return false;
  return haversineMeters(venue.lat, venue.lng, lat, lng) <= 150;
}

// Index the dataset by the stable venue id, so a heritage key whose name has
// drifted apart from the dataset spelling can still be joined by identity.
export function buildVenueIdIndex(dataset) {
  const byId = new Map();
  for (const row of dataset) {
    const venueId = stableVenueIdFromKey(venueGroupingKey(row));
    if (byId.has(venueId)) continue;
    const lat = Number(row.latitude);
    const lng = Number(row.longitude);
    byId.set(venueId, {
      venueId,
      name: String(row.pub_name),
      address: String(row.address ?? ""),
      borough: row.primary_borough ? String(row.primary_borough) : null,
      lat: Number.isFinite(lat) ? lat : null,
      lng: Number.isFinite(lng) ? lng : null,
    });
  }
  return byId;
}

// A venue the Wikipedia London list added carries its article in `comment`. Its
// point came from that article or from a verified merge with the pub. The article is the
// place's identity, so a fact that cites it is about that venue and no other,
// whatever name the cache files it under. Without this a unique name took every
// article filed under it: the Putney White Lion published the Covent Garden
// White Lion's article.
const WIKIPEDIA_ARTICLE = /https:\/\/en\.wikipedia\.org\/wiki\/\S+/;

function buildVenueArticleIndex(dataset) {
  const byArticle = new Map();
  for (const row of dataset) {
    if (!String(row.source_datasets ?? "").includes("wikipedia_london_list")) continue;
    const article = String(row.comment ?? "").match(WIKIPEDIA_ARTICLE)?.[0];
    if (!article) continue;
    const venueIds = byArticle.get(article) ?? new Set();
    venueIds.add(stableVenueIdFromKey(venueGroupingKey(row)));
    byArticle.set(article, venueIds);
  }
  return byArticle;
}

function articleVenueMatch(sourceRef, articleIndex, idIndex) {
  const venueIds = sourceRef ? articleIndex.get(sourceRef) : undefined;
  return venueIds?.size === 1 ? idIndex.get([...venueIds][0]) ?? null : null;
}

// Heritage keys whose venue the dataset no longer spells the same way, joined
// by IDENTITY instead. A venue that is renamed ("The George Inn" is listed as
// "George (Southwark)") or merged into another lineage drops out of the name
// index, and the record silently loses its map link, its borough and its
// coordinates. Each entry names the CANONICAL venue id, which is then resolved
// through public/data/venue_id_aliases.json and looked up in the dataset, so a
// later merge follows rather than breaking, and an id the dataset no longer
// holds joins nothing rather than printing a link that leads nowhere. The
// record keeps its heritage NAME: the dataset spelling is what drifted, so
// adopting it would rename the pub and move its page.
export const VENUE_ID_BY_CACHE_KEY = {
  "the black friar, blackfriars": "venue-eltcmh",
  "the george inn": "venue-16ze6b1",
  "owl and pussycat": "venue-t3ii33",
  // Merged into their duplicates by canonicalize:venues on 2026-10-17.
  "anchor - bankside (southwark)": "venue-gv8lwa",
  "crown & horseshoes (enfield)": "venue-168ndjw",
  "queens, crouch end": "venue-1gy9xkj",
  "temperance billiard hall, fulham": "venue-bdf9cy",
  "the cock, fulham": "venue-x8tw9t",
  "the fox, palmers green": "venue-1qb9nzj",
  "the old shades": "venue-698bu3",
  "the only running footman": "venue-1b9434y",
  "ye olde mitre": "venue-68ns7y",
  "the cross keys, hammersmith": "venue-1c7e71q",
  "trafalgar tavern": "venue-1lj3hj4",
  // Merged into their OpenStreetMap or street-address records (#2808, #3036).
  eastbrook: "venue-cn9acj",
  "green man, putney": "venue-1k5hygo",
  "the winchester, highgate": "venue-ef5fl6",
};

function resolveVenueAlias(venueId, aliases) {
  let current = venueId;
  const seen = new Set();
  while (aliases && typeof aliases[current] === "string" && !seen.has(current)) {
    seen.add(current);
    current = aliases[current];
  }
  return current;
}

// A curated join carries no name: the heritage key owns that.
function curatedVenueMatch(cacheKey, idIndex, aliases, curatedIds) {
  const curated = curatedIds[cacheKey];
  if (!curated) return null;
  const row = idIndex.get(resolveVenueAlias(curated, aliases));
  if (!row) return null;
  return { venueId: row.venueId, name: null, address: row.address, borough: row.borough, lat: row.lat, lng: row.lng };
}

// --- text helpers ------------------------------------------------------------

// Joining words stay lowercase inside a name, so a key with no dataset row
// still reads as a pub name rather than a headline ("Owl and Pussycat", never
// "Owl And Pussycat"). The first word is always capitalised.
const TITLE_CASE_SMALL_WORDS = new Set([
  "a",
  "an",
  "and",
  "at",
  "by",
  "for",
  "in",
  "of",
  "on",
  "or",
  "the",
  "to",
]);

export function titleCase(value) {
  return String(value ?? "")
    .split(" ")
    .filter(Boolean)
    .map((word, index) =>
      index > 0 && TITLE_CASE_SMALL_WORDS.has(word)
        ? word
        : word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join(" ");
}

export function slugify(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/['']/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function ordinalSuffix(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return "th";
  switch (n % 10) {
    case 1:
      return "st";
    case 2:
      return "nd";
    case 3:
      return "rd";
    default:
      return "th";
  }
}

// Extract the EARLIEST cited era from fact text. Two candidate forms:
//   • a 4-digit year 1400–1999          → sort value = the year
//   • an "Nth century" (space or hyphen) → sort value = (N-1)*100
// Returns { era, eraSort } where era is the display string (year digits, or a
// normalised "Nth century"), or { era: null, eraSort: null } if neither appears.
// Nothing is invented: a period is only emitted if the cited text states it.
export function extractEra(text) {
  const haystack = String(text ?? "");
  const candidates = [];

  for (const m of haystack.matchAll(/\b(1[4-9]\d{2})\b/g)) {
    const year = Number(m[1]);
    // type rank 0 (year) so a year beats a same-sort century on ties.
    candidates.push({ sort: year, rank: 0, era: String(year) });
  }
  for (const m of haystack.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)[\s-]+centur(?:y|ies)\b/gi)) {
    const n = Number(m[1]);
    if (n < 1) continue;
    candidates.push({ sort: (n - 1) * 100, rank: 1, era: `${n}${ordinalSuffix(n)} century` });
  }

  if (candidates.length === 0) return { era: null, eraSort: null };
  candidates.sort((a, b) => a.sort - b.sort || a.rank - b.rank || (a.era < b.era ? -1 : a.era > b.era ? 1 : 0));
  const best = candidates[0];
  return { era: best.era, eraSort: best.sort };
}

// Extract an English Heritage listing grade from cited fact text: I, II* or II.
// NOTE ON THE REGEX: the alternation is ordered longest-first (II* before II
// before I) so a Grade II* pub captures the star rather than backtracking to a
// bare "II" — provenance-honesty is a hard rule, and a Grade II* pub is
// materially rarer/older than a Grade II one. The trailing (?![I\w]) rejects a
// following I or word char, so a stray "Grade III" (not a real English Heritage
// grade) matches nothing rather than being mis-read as "II" or "I".
export function extractListed(text) {
  const m = String(text ?? "").match(/Grade\s+(II\*|II|I)(?![I\w])/);
  return m ? m[1] : null;
}

// The single headline fact: prefer a wikipedia-source fact, else the first fact.
function pickHook(facts) {
  const wiki = facts.find((f) => f && f.source === "wikipedia" && typeof f.fact === "string");
  const chosen = wiki ?? facts.find((f) => f && typeof f.fact === "string");
  return chosen ? String(chosen.fact).trim() : "";
}

// Normalise a raw cache fact to exactly {source, fact, sourceRef?}.
function normaliseFact(fact) {
  // Trim the cited text so downstream era/listed extraction and the citation
  // hook match operate on the same clean string the UI renders — otherwise
  // leading/trailing whitespace can skew the hook and text-scan matches.
  const out = { source: fact.source, fact: String(fact.fact).trim() };
  if (fact.sourceRef != null && fact.sourceRef !== "") out.sourceRef = fact.sourceRef;
  if (fact.paraphrase === true) out.paraphrase = true;
  return out;
}

// Curated venue status for historic pubs (captain audit lane E). Keyed by the
// same normalised cache key heritage_cache uses — never guessed at render time.
const VENUE_STATUS_BY_CACHE_KEY = {
  "the colony room": "closed",
  "the black cap": "closed",
  "the sir george robey": "demolished",
};

// Pure builder: heritage cache (object keyed by normalised name) + dataset rows
// → the sorted, slugged HistoricPub records that MAY be published, plus every
// fact and record the publication gates withheld and why. Deterministic and
// side-effect free.
export function buildHistoricPublication({
  heritageCache,
  dataset,
  venueAliases = {},
  venueIdsByCacheKey = VENUE_ID_BY_CACHE_KEY,
}) {
  const venueIndex = buildVenueNameIndex(dataset);
  const venueIdIndex = buildVenueIdIndex(dataset);
  const venueArticleIndex = buildVenueArticleIndex(dataset);

  const records = [];
  const quarantined = [];
  // Iterate cache keys in sorted order so the pre-slug build order is stable
  // (slugs are assigned after the final sort, but sorting the input first keeps
  // the whole pipeline order-independent of JS object insertion order).
  for (const cacheKey of Object.keys(heritageCache).sort()) {
    const rawFacts = heritageCache[cacheKey];
    if (!Array.isArray(rawFacts) || rawFacts.length === 0) continue;
    const raw = rawFacts.filter((entry) => entry && typeof entry.fact === "string" && entry.fact.trim());
    if (raw.length === 0) continue;

    const curated = curatedVenueMatch(cacheKey, venueIdIndex, venueAliases, venueIdsByCacheKey);
    const candidates = venueIndex.get(cacheKey) ?? (curated ? [curated] : []);
    const byVenue = new Map();
    for (const entry of raw) {
      const fact = normaliseFact(entry);
      // A sentence filed as a source's own words that nobody has checked word
      // for word against that source. It stays in the cache for a checked pass
      // to restore, and is never published as the source's or as ours.
      if (entry.unverifiedQuote === true) {
        quarantined.push({ cacheKey, name: titleCase(cacheKey), reason: "unverified-quote",
          detail: `not confirmed against ${fact.sourceRef ?? "its source"}`, fact: fact.fact });
        continue;
      }
      const evidence = entry.sourceRef
        ? raw.filter((other) => other.sourceRef === entry.sourceRef)
        : [entry];
      const matches = candidates.length > 1
        ? candidates.filter((venue) => evidence.some((item) => addressMatches(venue, item) || coordinatesMatch(venue, item)))
        : candidates.length === 1 ? candidates : [{
          venueId: null, name: null, borough: null, lat: null, lng: null,
        }];
      const articleVenue = articleVenueMatch(entry.sourceRef, venueArticleIndex, venueIdIndex);
      if (articleVenue && matches.some((venue) => venue.venueId !== articleVenue.venueId)) {
        quarantined.push({ cacheKey, name: titleCase(cacheKey), reason: "article-describes-another-venue",
          detail: `the cited article added ${articleVenue.name}, a different venue`, fact: fact.fact });
        continue;
      }
      if (matches.length !== 1) {
        quarantined.push({ cacheKey, name: titleCase(cacheKey), reason: "unresolved-venue-identity",
          detail: "the shared name has no unique address, postcode or coordinate match", fact: fact.fact });
        continue;
      }
      const match = matches[0];
      const group = byVenue.get(match.venueId) ?? { match, cited: [] };
      group.cited.push(fact);
      byVenue.set(match.venueId, group);
    }
    for (const { match, cited: venueFacts } of [...byVenue.values()].sort((a, b) => a.match.venueId.localeCompare(b.match.venueId))) {
      const name = match.name || titleCase(cacheKey);

      const facts = [];
      for (const fact of venueFacts) {
        const finding = internalLanguageFinding(fact.fact);
        if (finding) {
          quarantined.push({
            cacheKey,
            name,
            reason: "internal-language",
            detail: describeInternalLanguage(finding),
            fact: fact.fact,
          });
          continue;
        }
        const conflict = heritagePlaceConflict({
          text: fact.fact,
          sourceRef: fact.sourceRef,
          venueBorough: match.borough,
        });
        if (conflict) {
          quarantined.push({
            cacheKey,
            name,
            reason: conflict.reason,
            detail: conflict.why,
            fact: fact.fact,
          });
          continue;
        }
        facts.push(fact);
      }
      if (facts.length === 0) {
        quarantined.push({
          cacheKey,
          name,
          reason: "no-publishable-facts",
          detail: "every cited fact for this pub was withheld",
          fact: null,
        });
        continue;
      }

      // The date and the listing grade are scanned across ALL published fact text
      // for this venue. `era` is deliberately NARROWER than `date`: it carries the
      // value only when the type is evidence of age, so an event year reaches the
      // card as a labelled event and reaches no ordering at all.
      const allText = facts.map((f) => f.fact).join("  ");
      const date = classifyHeritageDate(allText);
      const era = date && date.ageSortYear != null ? date.value : null;
      const eraSort = date ? date.ageSortYear : null;
      const listed = extractListed(allText);

      records.push({
        venueId: match.venueId,
        name,
        borough: match.borough,
        lat: match.lat,
        lng: match.lng,
        hook: pickHook(facts),
        facts,
        era,
        dateValue: date ? date.value : null,
        datePrecision: date ? date.precision : null,
        dateType: date ? date.type : null,
        dateLabel: date ? date.label : null,
        listed,
        sourced: true,
        venueStatus: VENUE_STATUS_BY_CACHE_KEY[cacheKey] ?? null,
        _eraSort: eraSort, // private sort key, stripped before emit
      });
    }
  }

  // Sort: era ascending (earliest first), records with no era last, then name.
  records.sort((a, b) => {
    const aNull = a._eraSort == null;
    const bNull = b._eraSort == null;
    if (aNull !== bNull) return aNull ? 1 : -1;
    if (!aNull && a._eraSort !== b._eraSort) return a._eraSort - b._eraSort;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });

  // Assign slugs in final (sorted) order so collisions resolve deterministically.
  const usedSlugs = new Map();
  const published = records.map((rec) => {
    const base = slugify(rec.name) || "pub";
    const count = usedSlugs.get(base) ?? 0;
    usedSlugs.set(base, count + 1);
    const slug = count === 0 ? base : `${base}-${count + 1}`;
    // Emit keys in the documented schema order.
    return {
      venueId: rec.venueId,
      name: rec.name,
      slug,
      borough: rec.borough,
      lat: rec.lat,
      lng: rec.lng,
      hook: rec.hook,
      facts: rec.facts,
      era: rec.era,
      dateValue: rec.dateValue,
      datePrecision: rec.datePrecision,
      dateType: rec.dateType,
      dateLabel: rec.dateLabel,
      listed: rec.listed,
      sourced: rec.sourced,
      ...(rec.venueStatus ? { venueStatus: rec.venueStatus } : {}),
    };
  });

  return { records: published, quarantined };
}

// The records alone, for callers that only want the index.
export function buildHistoricIndex(options) {
  return buildHistoricPublication(options).records;
}

// --- io ----------------------------------------------------------------------

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

async function readVenueAliases(aliasPath) {
  try {
    const parsed = await readJson(aliasPath);
    const aliases = parsed && typeof parsed === "object" ? parsed.aliases : null;
    return aliases && typeof aliases === "object" ? aliases : {};
  } catch {
    return {};
  }
}

export async function generate({
  cachePath = CACHE_PATH,
  datasetPath = DATASET_PATH,
  aliasPath = ALIAS_PATH,
  outPath = OUT_PATH,
  registryPath = REGISTRY_PATH,
} = {}) {
  const registry = await readJson(registryPath);
  const historic = registry.datasets.find((entry) => entry.id === "historic_pubs");
  if (historic?.stamp?.kind !== "literal") {
    throw new Error("historic_pubs requires a literal freshness stamp");
  }
  const heritageCache = await readJson(cachePath);
  const dataset = await readJson(datasetPath);
  const venueAliases = await readVenueAliases(aliasPath);
  const { records, quarantined } = buildHistoricPublication({
    heritageCache,
    dataset,
    venueAliases,
  });
  // Pretty-printed + trailing newline for a clean, diff-friendly, stable file.
  await writeFile(outPath, `${JSON.stringify(records, null, 2)}\n`);
  historic.stamp.value = new Date().toISOString();
  await writeFile(registryPath, `${JSON.stringify(registry, null, 2)}\n`);

  const matched = records.filter((r) => r.venueId != null).length;
  const withEra = records.filter((r) => r.era != null).length;
  const withDate = records.filter((r) => r.dateValue != null).length;
  const withListed = records.filter((r) => r.listed != null).length;
  return {
    records,
    quarantined,
    total: records.length,
    matched,
    withEra,
    withDate,
    withListed,
    outPath,
  };
}

async function main() {
  const summary = await generate();
  console.log(`historic pubs: ${summary.total} records`);
  console.log(`  matched to a venue id: ${summary.matched}`);
  console.log(`  with a stated date:    ${summary.withDate}`);
  console.log(`  dated by age evidence: ${summary.withEra}`);
  console.log(`  with a listing grade:  ${summary.withListed}`);
  // A withheld fact is a FINDING, not a silent drop: it is named here so the
  // cache entry behind it can be corrected rather than quietly disappearing.
  if (summary.quarantined.length > 0) {
    console.log(`quarantined (not published): ${summary.quarantined.length}`);
    for (const item of summary.quarantined) {
      console.log(`  [${item.reason}] ${item.name}: ${item.detail}`);
    }
  }
  console.log(`wrote: ${path.relative(ROOT, summary.outPath)}`);
}

// Run only when invoked directly (not when imported by the test).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
