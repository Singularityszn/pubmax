import cities from "@/public/data/cities/venue_id_aliases.json";
import owners from "@/data/uk_prices/curated_listing_owners.json";
import { listingBundleDrinkFields } from "@/lib/bundleDrinkFields";
import { isNonAlcoholicDrink } from "@/lib/nonAlcoholicDrinks";
import { beerPintServing, isCiderLabel } from "@/lib/beerPintServing";
import { namedComparisonDrinkKey } from "@/lib/namedComparisonDrinkKey";
import { harvestSource, isHarvestableDrinkUpdateUrl, openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import { isValidObservedAt } from "@/lib/priceUpdateRowShape";
import { branchMenuRows, type BranchMenuPack } from "@/lib/harvest/branchMenuListings";
import { pintPageListings, type PintPagePack } from "@/lib/harvest/pintPageListings";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

export const DIRECTORY_LISTINGS = [
  { sourceId: "centmap", publisher: "Centmap", file: "centmap_london.json" },
  { sourceId: "out-in-chester", publisher: "Out In Chester", file: "out_in_chester.json" },
  { sourceId: "guinness-map-uk", publisher: "The Guinness Map", file: "guinness_map_uk.json" },
  { sourceId: "getpint-ni", publisher: "GetPint", file: "getpint_ni.json" },
  { sourceId: "pubscene-uk", publisher: "PubScene", file: "pubscene_uk.json" },
  { sourceId: "pintindex-uk", publisher: "PintIndex", file: "pintindex_uk.json" },
  { sourceId: "london-pint-finder", publisher: "London Pint Finder", file: "london_pint_finder.json" },
  { sourceId: "pint-tracker-ni", publisher: "Pint Tracker", file: "pint_tracker_ni.json" },
  { sourceId: "pinpint-uk", publisher: "PinPint", file: "pinpint_uk.json" },
  { sourceId: "unipints-uk", publisher: "UniPints", file: "unipints.json" },
  { sourceId: "whoozgot-uk", publisher: "WhoozGot", file: "whoozgot.json" },
] as const;

type DirectoryPrice = {
  venueId: string;
  venueName?: string;
  card?: {
    path: string; venue: string; product: string; price: string; serving: string;
    age: string; readAt: string; receiptSha256: string; submittedAsPrinted?: string;
  };
  sourceUrl: string;
  drinkLabel: string;
  servingSize: string;
  category: string;
  priceGbp: number;
  observedAt: string;
  checkedAge: string;
  evidence?: {
    display: string; section?: string;
    price?: number; at?: string; zero?: boolean;
    currency?: string; status?: string; validFrom?: string;
    fhrsId?: string; heading?: string; menuDate?: string; reportDate?: string; rank?: number;
  };
  currency?: string;
  receiptSha256?: string;
  basis?: string;
  dateBasis?: string;
  priceSource?: string;
  headlineStatus?: string;
  additional?: boolean;
  reportCount?: number;
  osmId?: string;
  readAt: string;
};

type DirectoryPack = { sourceId: string; source: string; readAt: string; rows: DirectoryPrice[] };

// These menus still link to the former OSM objects. Match each page only
// to the replacement at the same numbered address.
const londonMenuReplacements = new Map([
  ["/pub/oneills-way54666911/", "venue-uk-n14178744656"], // 37-38 Great Marlborough Street
  ["/pub/the-lillie-langtry-way120935754/", "venue-uk-w1547532718"], // 19 Lillie Road
  ["/pub/the-slug-and-lettuce-way202193348/", "venue-uk-n14178896101"], // 19-20 Hanover Street
]);

function londonBranchMatches(row: DirectoryPrice, path: string) {
  const osm = /^(node|way|relation)\/([1-9]\d*)$/.exec(row.osmId ?? "");
  if (!osm || !path.endsWith("-" + osm[1] + osm[2] + "/")) return false;
  const ref = osm[1]![0]! + osm[2]!;
  const replacement = londonMenuReplacements.get(path);
  if (replacement) return row.venueId === replacement;
  return !row.venueId.startsWith("venue-uk-") || row.venueId === "venue-uk-" + ref;
}

function londonMenuMatches(row: DirectoryPrice, path: string) {
  if (!londonBranchMatches(row, path)) return false;
  if (row.currency !== "GBP" || !/^[a-f0-9]{64}$/.test(row.receiptSha256 ?? "") ||
      Math.round(row.priceGbp * 100) / 100 !== row.priceGbp) return false;
  if (!/^(?:Pint|Glass|Bottle|Flight|Paddle|Cocktail|Not stated|(?:200|250|275|330|355|440|500|538|550)ml)$/.test(row.servingSize)) return false;
  if (row.headlineStatus !== "exact" && row.headlineStatus !== "approx") return false;
  const pint = row.servingSize === "Pint";
  if (row.additional !== undefined && (row.additional !== true || !pint || row.category !== "beer")) return false;
  if (pint && (row.headlineStatus !== "exact" || (row.category !== "beer" && row.category !== "other"))) return false;
  if (row.basis === "headline" || row.basis === "other-drinks") {
    return row.headlineStatus === "exact" && row.dateBasis === "read" && row.observedAt === row.readAt && row.checkedAge === "Page read" &&
      (row.basis !== "headline" || pint);
  }
  // A packaged menu can carry an estimated headline, even in its structured data.
  if (row.dateBasis !== undefined || !/^\d{4}-\d{2}-\d{2}$/.test(row.observedAt) ||
      row.checkedAge !== "Menu as of " + row.observedAt) return false;
  return row.basis === "packaged-menu" ? !pint : row.basis === "draught-menu" && row.headlineStatus === "exact";
}

// Match each page to the reviewed branch and its exact street-address receipt.
// A Black Cat Club in Leeds or Liverpool cannot use the Manchester card.
const pintIndexBranches = new Map(Object.entries(owners["pintindex-uk"]));

// A submission date belongs to the card. Older captures only give a week interval.
function pintIndexMatches(row: DirectoryPrice, path: string, packReadAt: number) {
  const card = row.card;
  const branch = pintIndexBranches.get(path);
  if (!branch || row.venueId !== branch.venueId || row.osmId !== branch.osmId ||
      row.venueName !== branch.venueName || row.receiptSha256 !== branch.receiptSha256) return false;
  if (!card || path !== card.path ||
      !card.venue?.trim() || card.venue !== row.venueName || card.product !== row.drinkLabel ||
      !namedComparisonDrinkKey(row.drinkLabel) || isCiderLabel(row.drinkLabel)) return false;
  if (row.currency !== "GBP" || row.basis !== "named-pint" || row.category !== "beer" ||
      row.servingSize !== "Pint" || card.serving !== "Pint" || row.priceGbp !== Number(row.priceGbp.toFixed(2)) ||
      card.age !== row.checkedAge || !isValidObservedAt(card.readAt, packReadAt) ||
      !/^[a-f0-9]{64}$/.test(row.receiptSha256 ?? "") || !/^[a-f0-9]{64}$/.test(card.receiptSha256)) return false;
  if ("submission" in branch) {
    const fact = branch.submission;
    if (row.dateBasis !== "reported-submission-day" || card.submittedAsPrinted !== fact.printed ||
        card.receiptSha256 !== fact.cardSha256 || card.product !== fact.product || card.age !== fact.age ||
        row.priceGbp !== fact.priceGbp || card.price !== "£" + row.priceGbp.toFixed(2) ||
        !isValidObservedAt(row.observedAt, Date.parse(card.readAt))) return false;
    const day = new Date(row.observedAt);
    return row.observedAt === day.toISOString().slice(0, 10) && fact.printed.startsWith("Last submitted " +
      day.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) + ", ");
  }
  return matchesPintIndexWeek(row, card);
}

function matchesPintIndexWeek(row: DirectoryPrice, card: NonNullable<DirectoryPrice["card"]>) {
  const weeks = /^Updated ([1-9]\d?) weeks? ago$/.exec(row.checkedAge);
  if (!weeks || card.submittedAsPrinted !== undefined || row.dateBasis !== "earliest-week-bound" ||
      card.price !== "£ " + row.priceGbp.toFixed(2)) return false;
  const earliest = new Date(Date.parse(card.readAt) - (Number(weeks[1]) + 1) * 7 * 86_400_000);
  return row.observedAt === earliest.toISOString().slice(0, 10);
}

function ukReportMatches(sourceId: string, row: DirectoryPrice, path: string) {
  if (row.currency !== "GBP" || !/^[a-f0-9]{64}$/.test(row.receiptSha256 ?? "")) return false;
  if (sourceId === "pint-tracker-ni") {
    return path !== "/pubs/northern-ireland" && row.basis === "pint" && row.category === "beer" && row.servingSize === "Pint";
  }
  const osm = /^(node|way|relation)\/(\d+)$/.exec(row.osmId ?? "");
  if (!osm) return false;
  const ref = osm[1]![0]! + osm[2]!;
  if (!path.endsWith("-osm" + ref + "/") || (row.venueId.startsWith("venue-uk-") && row.venueId !== "venue-uk-" + ref)) return false;
  if (row.basis === "named") return row.servingSize === "Not stated";
  return row.basis === "pint" && row.reportCount === 1 && row.category === "beer" &&
    row.drinkLabel === "Beer" && row.servingSize === "Pint";
}

// A coordinate match on one public page cannot authorise a similarly named
// pub. Retain the reviewed OSM reference, menu owner and page digest together.
const chesterPages = new Map(Object.entries(owners["out-in-chester"]));
const chesterSections: Record<string, readonly string[]> = {
  "Bottles & Cans": ["beer", "other", "alcohol-free"],
  Draught: ["beer", "other", "alcohol-free"],
  Cocktails: ["cocktail", "other", "alcohol-free", "shot"],
  "Soft Drinks": ["soft-drink", "coffee", "alcohol-free"],
  Spirits: ["other", "gin", "rum", "whisky", "vodka", "alcohol-free", "wine", "shot"],
  Wine: ["wine", "alcohol-free"],
  "bottled-beer": ["beer", "other", "alcohol-free"],
  drinks: ["coffee", "soft-drink", "other", "beer", "wine"],
  "hot-drink": ["soft-drink", "coffee"],
  "hot-drinks": ["soft-drink", "coffee"],
  shot: ["shot"],
};

// Compare the entire printed product and measure. The directory uses "item"
// for some named pitchers and "each" for several coffees on one line.
function chesterMeasureMatches(row: DirectoryPrice, printed: string) {
  const { drinkLabel: name, servingSize: size } = row;
  const unit = size.toLowerCase();
  if (size === "Half pint") return printed === name + " ( half )";
  if (size === "Pint (assumed)") {
    if (!row.additional || row.evidence?.section !== "Draught") return false;
    if (row.category === "beer") {
      return printed === name && beerPintServing("beer", null, name) && !/\b(?:half|thirds?)\b|[½⅓⅔]/i.test(name);
    }
    return row.category === "alcohol-free" && printed === name + " ( item )" &&
      /^(?:Peroni Nastro Azzurro 0\.0%|Rekorderlig 0% Strawberry-Lime|Guinness 0%)$/.test(name);
  }
  if (size === "Half-bottle") return row.category === "wine" && printed === name + " ( half-bottle )";
  if (size === "Pitcher") return printed === name + " ( pitcher )" ||
    (/\bpitcher$/i.test(name) && (printed === name || printed === name + " ( item )"));
  if (size === "Not stated") {
    if (printed.endsWith(" ( each )")) return printed.slice(0, -9).split(" / ").includes(name);
    return printed === name || printed === name + " ( item )";
  }
  const ml = /^(\d{2,3}ml)( bottle)?$/.exec(size);
  if (!ml) return /^(?:Bottle|Glass|Pint|Can|Single|8oz)$/.test(size) && printed === name + " ( " + unit + " )";
  const volume = ml[1]!;
  const units = ml[2] ? ["bottle"] : [volume, "glass", "item"];
  return units.some((kind) => {
    const prefix = printed.slice(0, -(kind.length + 5));
    if (!printed.endsWith(" ( " + kind + " )")) return false;
    if (prefix === name) return kind === volume || (kind === "item" && name.split(" ").includes(volume));
    return prefix === name + " " + volume || prefix === name + " (" + volume + ")";
  });
}

// Watergates groups bottles, mixed drinks and measures under one heading.
// Keep the extra choices out of comparisons, including the zero-proof spirits.
const watergatesMeasures = new Map<string, readonly string[]>([
  ["wine", ["175ml", "200ml", "250ml", "Bottle"]],
  ["alcohol-free", ["25ml", "50ml", "Bottle", "Not stated"]],
  ["cocktail", ["Not stated"]],
  ...["gin", "rum", "vodka", "whisky", "other"].map((kind) => [kind, ["25ml", "50ml"]] as const),
]);

function chesterSectionMatches(row: DirectoryPrice, section?: string) {
  if (row.sourceUrl === "https://outinchester.com/venues/watergates-bar") {
    return section === "drinks" && row.additional === true &&
      isNonAlcoholicDrink(row.drinkLabel) === (row.category === "alcohol-free") &&
      watergatesMeasures.get(row.category)?.includes(row.servingSize) === true;
  }
  return !!section && Object.hasOwn(chesterSections, section) && chesterSections[section]!.includes(row.category);
}

function chesterMenuMatches(row: DirectoryPrice) {
  const owner = chesterPages.get(row.sourceUrl);
  const proof = row.evidence;
  if (!owner || !proof || row.venueId !== owner.venueId || row.venueName !== owner.venueName ||
      row.osmId !== owner.osmId || proof.heading !== owner.publishedName ||
      row.observedAt !== row.readAt || row.dateBasis !== "read" ||
      row.priceSource !== "Out In Chester menu photos" || row.checkedAge !== "Menu photos, date not printed") return false;
  const matches = (receipt: { readAt: string; receiptSha256: string }) =>
    row.readAt === receipt.readAt && row.receiptSha256 === receipt.receiptSha256;
  if (!matches(owner) && !(row.additional && "otherReceipts" in owner && owner.otherReceipts.some(matches))) return false;
  if (!chesterSectionMatches(row, proof.section)) return false;
  if (row.category === "beer" && (isCiderLabel(row.drinkLabel) || isNonAlcoholicDrink(row.drinkLabel))) return false;
  const amount = " £ " + row.priceGbp.toFixed(2);
  return row.currency === "GBP" && Number(row.priceGbp.toFixed(2)) === row.priceGbp &&
    proof.display.endsWith(amount) && chesterMeasureMatches(row, proof.display.slice(0, -amount.length));
}

const reportPages = new Map(Object.entries(owners["reported-pint-pages"]));

// The Poole table includes a numbered report and an avatar before the pub name.
// Its other rows use different branches or only give a month.
function matchesPoolePint(row: DirectoryPrice, publisherName: string, amount: string) {
  const proof = row.evidence;
  if (!proof || proof.fhrsId !== "1353073" || proof.heading !== "Cheapest verified pints" ||
      proof.reportDate !== "2026-12-28" || row.observedAt !== proof.reportDate ||
      row.checkedAge !== "Reported " + proof.reportDate || row.category !== "beer") return false;
  return proof.rank !== undefined && [3, 4, 9, 10, 12].includes(proof.rank) &&
    proof.display === proof.rank + "BC" + publisherName + row.drinkLabel + "28 Dec 2026" + amount;
}

function matchesPintReport(row: DirectoryPrice, sourceId: string) {
  const branch = reportPages.get(row.sourceUrl);
  const proof = row.evidence;
  if (!branch || !proof || row.venueId !== branch.venueId || row.venueName !== branch.venueName ||
      row.osmId !== branch.osmId || row.receiptSha256 !== branch.receiptSha256 ||
      row.currency !== "GBP" || row.basis !== "pint" || row.servingSize !== "Pint" ||
      row.priceGbp !== Number(row.priceGbp.toFixed(2))) return false;
  const amount = "£" + row.priceGbp.toFixed(2);
  if (sourceId === "pubscene-uk") {
    if (row.sourceUrl === "https://pubscene.co.uk/towns/poole") return matchesPoolePint(row, branch.publisherName, amount);
    const category = isCiderLabel(row.drinkLabel) ? "other" : row.drinkLabel.includes("alcohol-free") ? "alcohol-free" : "beer";
    return row.category === category && proof.fhrsId === "219989" && proof.heading === "Cheapest verified pints" &&
      proof.menuDate === "2026-09-09" && row.observedAt === proof.menuDate && row.checkedAge === "Menu dated " + proof.menuDate &&
      proof.display === branch.publisherName + row.drinkLabel + "Menu dated 9 Sep 2026Price may be out of date" + amount;
  }
  if (row.category !== "beer" || row.checkedAge !== "Reported " + row.observedAt || proof.price !== row.priceGbp) return false;
  if (sourceId === "getpint-ni") {
    return row.drinkLabel === "Harp" && proof.currency === "GBP" && proof.status === "approved" &&
      proof.display === "Pint of Harp at " + branch.publisherName && row.observedAt === proof.validFrom &&
      Date.parse(proof.at ?? "") === Date.parse(row.observedAt);
  }
  return sourceId === "guinness-map-uk" && row.drinkLabel === "Guinness" && proof.zero === false &&
    proof.display === amount + " a pint" && proof.at === row.observedAt;
}

const centmapPages = new Map(Object.entries(owners.centmap));

function centmapMenuMatches(row: DirectoryPrice) {
  const owner = centmapPages.get(row.sourceUrl);
  const proof = row.evidence;
  if (!owner || !proof || row.venueId !== owner.venueId || row.venueName !== owner.venueName ||
      row.osmId !== owner.osmId || row.receiptSha256 !== owner.receiptSha256 || row.readAt !== owner.readAt ||
      row.observedAt !== owner.priceDate || row.dateBasis !== "menu-update" || row.basis !== "regular" ||
      row.currency !== "GBP" || row.priceGbp !== Number(row.priceGbp.toFixed(2))) return false;

  // The site prints three-letter months, including Sep. The en-GB locale can emit Sept.
  const date = new Date(row.observedAt).toUTCString().slice(5, 16).replace(/^0/, "");
  if (proof.section !== "Regular" || proof.menuDate !== date || row.checkedAge !== "Updated " + date ||
      proof.heading !== row.drinkLabel || isNonAlcoholicDrink(row.drinkLabel)) return false;
  const cider = isCiderLabel(row.drinkLabel);
  if (row.category !== (cider ? "other" : "beer")) return false;

  const size = row.servingSize;
  const menuOnly = owner.menuOnly || size !== "Pint" || cider;
  if (row.additional !== (menuOnly ? true : undefined)) return false;
  const amount = "£" + row.priceGbp.toFixed(2).replace(/\.00$/, "");
  // The Rosy Hue prints its half immediately under the named pint in the same table.
  if (size === "Half pint") {
    return owner.venueId === "venue-6ue95y" && row.drinkLabel === "Jubel Peach" && proof.display === "Half Pint " + amount;
  }
  return (size === "Pint" || size === "Bottle" || size === "Can") &&
    proof.display === row.drinkLabel + " " + size + " " + amount;
}

const cityAliases = new Map(Object.entries(cities.aliases));
const addressCorrections = new Map(Object.entries(owners["directory-address-corrections"]));

// A saved link can follow a new business at the same address. A price cannot.
function currentDirectoryPrice(row: DirectoryPrice): DirectoryPrice[] {
  const id = cityAliases.get(row.venueId);
  if (Object.hasOwn(cities.retired, id ?? row.venueId)) return [];
  if (!id) return [row];
  return addressCorrections.get(row.venueId) === id ? [{ ...row, venueId: id }] : [];
}

/** Keep the reported date or conservative age separate from the page read. */
export function directoryPriceRows(pack: DirectoryPack, sourceId: string): DirectoryPrice[] {
  const source = harvestSource(sourceId);
  if (!source?.access.allowed || source.kind !== "price-listing" || pack.sourceId !== sourceId ||
      pack.source !== source.label || !Array.isArray(pack.rows)) return [];
  const readAt = Date.parse(pack.readAt);
  return pack.rows.filter((row) => {
    if (!row.venueId || !row.drinkLabel?.trim() || !row.servingSize?.trim() ||
        !Number.isFinite(row.priceGbp) || row.priceGbp <= 0 || !row.checkedAge?.trim() ||
        !isValidObservedAt(row.readAt, readAt) || !isValidObservedAt(row.observedAt, Date.parse(row.readAt)) ||
        !isHarvestableDrinkUpdateUrl(row.sourceUrl)) return false;
    try {
      const url = openDataSourceUrl(sourceId, row.sourceUrl);
      if (url.search || url.hash) return false;
      if (sourceId === "centmap") return centmapMenuMatches(row);
      if (sourceId === "out-in-chester") return chesterMenuMatches(row);
      if (sourceId === "guinness-map-uk" || sourceId === "pubscene-uk" || sourceId === "getpint-ni") {
        return matchesPintReport(row, sourceId);
      }
      if (sourceId === "pintindex-uk") return pintIndexMatches(row, url.pathname, readAt);
      if (sourceId === "london-pint-finder") return londonMenuMatches(row, url.pathname);
      if (sourceId === "pinpint-uk" || sourceId === "pint-tracker-ni") return ukReportMatches(sourceId, row, url.pathname);
      return sourceId === "unipints-uk"
        ? /^\/(?:pubs|pints)\/[a-z0-9-]+\/?$/.test(url.pathname) && row.servingSize === "Pint"
        : sourceId === "whoozgot-uk" && /^\/venue\/[a-z0-9-]+\/?$/.test(url.pathname);
    } catch {
      return false;
    }
  }).flatMap(currentDirectoryPrice);
}

type MenuFact = Omit<DirectoryPrice, "readAt" | "checkedAge" | "servingSize"> & { servingSize?: string };

type Quote = Pick<UkPriceBundleRow, "sourceUrl" | "drinkLabel" | "category" | "servingSize" | "priceGbp" | "observedAt">;

function quoteKey(publisher: string, fact: Quote, subtype?: string): string {
  return JSON.stringify([publisher, fact.sourceUrl, fact.drinkLabel, fact.category, fact.servingSize,
    fact.priceGbp, fact.observedAt, subtype]);
}

/** Index the reviewed facts once, then match a venue's bundle rows in linear time. */
export function directoryMenuIndex(packs: DirectoryPack[], menus: BranchMenuPack[] = [], pages?: PintPagePack) {
  const byVenue = new Map<string, Set<string>>();
  const subtypeCache = new Map<string, string | null>();
  function add(publisher: string, rows: MenuFact[]) {
    for (const fact of rows) {
      if (fact.venueId.startsWith("venue-uk-")) continue;
      const accepted = byVenue.get(fact.venueId) ?? new Set<string>();
      const { drinkSubtype } = listingBundleDrinkFields(fact, fact.category, subtypeCache);
      accepted.add(quoteKey(publisher, fact, drinkSubtype));
      byVenue.set(fact.venueId, accepted);
    }
  }
  for (const pack of packs) add(pack.source, directoryPriceRows(pack, pack.sourceId));
  if (pages) add(pages.source, pintPageListings(pages));
  for (const pack of menus) add(pack.source, branchMenuRows(pack, pack.sourceId, true));
  return {
    has: (venueId: string) => byVenue.has(venueId),
    venueIds: () => byVenue.keys(),
    matches: (row: UkPriceBundleRow) => {
      if (row.lane !== "listing-site" || row.standing !== "listed" || !row.publisher ||
          !row.sourceUrl || !row.drinkLabel) return false;
      return byVenue.get(row.venueId)?.has(quoteKey(row.publisher, row, row.drinkSubtype)) ?? false;
    },
  };
}
