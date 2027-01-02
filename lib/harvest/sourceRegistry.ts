// Which London sources the harvest may read, and the evidence for each answer.
//
// A SKIP IS A FINDING, NOT A GAP. Every source the harvest knows about is in
// this table whether it may be read or not, each carrying the rule that decided
// it and the day that rule was checked. The run report prints the skips beside
// the counts, so "we harvested nothing from Mitchells & Butlers" reads as a
// recorded decision with a reason rather than as coverage nobody noticed was
// missing. Registered-source fetchers take their URLs from this table.
// Separate venue own-site reads follow docs/data/SOURCE_LEDGER.md.
//
// THE CURRENT IMPLEMENTATION REFUSES `robots-unreadable` pending removal:
// several Mitchells & Butlers brands answer their own robots.txt with a
// challenge page, so no permission can be established, and a page we cannot ask
// about is a page we do not take. The same goes for a site whose robots.txt
// admits ordinary crawlers but names the headless-renderer class Firecrawl
// belongs to in a Disallow - the narrower rule is the one that binds.
//
// FIRST PARTY IS THE DEFAULT AND A LISTINGS SITE IS THE EXCEPTION, which is why
// every ticketing aggregator here is refused. That is continuous with
// docs/EVENT_SOURCES_RESEARCH_2026-07-18.md, which chose official APIs over
// scraping aggregators for the same reason. A non-first-party source that IS
// allowed states its own exception in `nonFirstPartyException`, naming what it
// may take, so the permission is as narrow as the decision that granted it.

import { areaNewsSources } from "./areaNewsSources.ts";
import { eventApiSources } from "./eventApiSources.ts";
import { pubPintSources } from "./pubPintSources.ts";
import { transportSources } from "./transportSources.ts";

/** Why a source is not read this run. */
export const HARVEST_SKIP_REASONS = [
  "robots-disallowed",
  "robots-unreadable",
  "terms-forbid-commercial-use",
  // PERMITTED, AND STILL EMPTY. A chain whose robots admit us but whose prices
  // live in its Order and Pay app publishes nothing a reader may take. That is
  // a fact about the SOURCE and not about our permission, so it needs its own
  // word: refusing it as `robots-disallowed` would libel a host that said yes,
  // and dropping it from the table would lose the finding entirely.
  "publishes-no-web-price",
  "no-firecrawl-key",
  "budget-exhausted",
  "not-scheduled-this-run",
] as const;
export type HarvestSkipReason = (typeof HARVEST_SKIP_REASONS)[number];

export type HarvestSourceKind =
  | "chain-deals"
  | "venue-events"
  | "pub-facts"
  // A chain's own published menu prices. Its own kind rather than a flavour of
  // `chain-deals`, because a DEAL is an offer with a day on it and a PRICE is
  // what a pint costs tonight, and only the second may reach a price surface.
  | "chain-menu-prices"
  // A chain's own list of the pubs it runs today. It names pubs, places and
  // opening hours and never a price, which is why it is not a flavour of
  // `chain-menu-prices`.
  | "pub-directory"
  // A quiz company's own list of the pubs where it runs a weekly quiz. It names
  // a pub, a weekday, a start time and an entry fee, and never a drink price.
  // Its own kind rather than `venue-events`, because the Context.dev lane reads
  // every first-party `venue-events` page through a model, and this list is
  // read as structured facts by one reader.
  | "quiz-directory"
  // A public body's or a commons' open-data API, read by a builder into its
  // own committed pack. Its permission is the publisher's open licence and API
  // terms rather than robots.txt, and it states facts about businesses it does
  // not own, so every row is a non-first-party exception. A builder never
  // types its URL: it asks `openDataSourceUrl` for one.
  | "open-data"
  // A third party's published price index, read by a builder into a committed
  // pack under a narrow facts-only exception. It is not first party for any
  // pub, so a row it yields is a listed price and never a confirmed one. Its
  // builder takes its URLs from `openDataSourceUrl` like an open-data builder.
  | "price-listing"
  // A listings site's public city pages, read by one structured reader into
  // What's-On rows. Never a venue's own page, so never the Context.dev lane.
  | "event-listing"
  // A search or page-reading service that a job asks instead of the publisher.
  // Its own terms bind, beside the terms of each page it reads for us.
  | "search-service"
  // A news publisher the area-news job may read, one row for each. Only
  // `isHarvestableAreaNewsUrl` grants it, so no other lane may read its pages.
  | "area-news";

type HarvestSourceAccess =
  | { allowed: true; evidence: string; checkedOn: string }
  | { allowed: false; reason: HarvestSkipReason; evidence: string; checkedOn: string };

export type HarvestSource = {
  id: string;
  /** Provenance label carried by every row this source produces. */
  label: string;
  /** Provenance URL, and the page the fetcher actually reads. */
  url: string;
  kind: HarvestSourceKind;
  /** True when the publisher owns the thing published (an operator, not a listings site). */
  firstParty: boolean;
  access: HarvestSourceAccess;
  /**
   * Why a publisher that does not own what it publishes is nonetheless read.
   * FIRST PARTY IS THE DEFAULT, so an allowed non-first-party source states its
   * own exception here - what it may take, and what it may not - or the fence
   * refuses it.
   */
  nonFirstPartyException?: string;
  /**
   * Seconds a polite reader waits between requests to this host, when the host
   * publishes a Crawl-delay. Absent means the host asked for none.
   */
  crawlDelaySeconds?: number;
  /**
   * The other hosts this chain publishes the SAME rendered menu on.
   *
   * A source row carries one url, and a chain publishes its estate across
   * several brand domains. Naming them here is what lets the rendered lane read
   * a Hungry Horse menu under the Greene King permission that actually covers
   * it, instead of treating each brand as an unargued host.
   */
  renderedMenuHosts?: readonly string[];
  /**
   * What a chain appends to a pub's own page to reach that pub's menu. Absent
   * means `/menu`, which is what every chain in this table uses today.
   */
  menuPathSuffix?: string;
  /**
   * Path prefixes the host's robots.txt disallows for `User-agent: *`.
   * `openDataSourceUrl` refuses a URL under any of them before it is asked.
   */
  disallowedPaths?: readonly string[];
  /** Match the decoded lowercase path plus any query and fragment on an approved directory. */
  publicListingPath?: RegExp;
  /** Public pages for discovery only. Their amounts cannot support individual price claims. */
  discoveryPath?: RegExp;
  /** What this source is expected to yield, and what it plainly will not. */
  notes: string;
};

const CHECKED_ON = "2026-08-09";

/** The day the chain menu-price sources below were re-read, live. */
const PRICE_CHECKED_ON = "2026-09-03";

/**
 * The day a chain's menu was re-read WITH A BROWSER.
 *
 * Kept apart from PRICE_CHECKED_ON because the two answer different questions.
 * A document read says what the served HTML states; a rendered read says what
 * the page states to a reader. Greene King answered "nothing" to the first and
 * "102 prices" to the second on consecutive days, so a verdict has to carry
 * which question it answered.
 */
const RENDER_CHECKED_ON = "2026-09-04";
// The events aggregators, re-read against the live robots.txt on this day.
const EVENTS_CHECKED_ON = "2026-09-07";
// The Wetherspoon pub directory, re-read against the live robots.txt and read in
// full on this day.
const DIRECTORY_CHECKED_ON = "2026-09-14";
// The open-data APIs, last checked on this day on each builder's first networked
// run. Not every terms page could be read: each row's evidence says what was
// read live and what was not.
const OPEN_DATA_CHECKED_ON = "2026-10-17";
// The quiz directory, read against the live robots.txt, its page list and its
// footer on this day.
const QUIZ_CHECKED_ON = "2026-10-28";
// The Guinndex price index, read against its live robots.txt, /terms,
// /voice.txt and /llms.txt on this day.
const GUINNDEX_CHECKED_ON = "2026-11-09";
// The PubWatch UK price listing, read against its live robots.txt, /terms and
// /sitemap.xml on this day.
const PUBWATCH_CHECKED_ON = "2026-12-16";
// Luma's discover pages, read against the live robots.txt on this day.
const LUMA_CHECKED_ON = "2026-12-05";
// The Cheapest Pint site, read against its live robots.txt, sitemap and pub
// pages on this day.
const CHEAPEST_PINT_CHECKED_ON = "2026-12-05";
// The captain's ruling that public pub data is read regardless of robots.txt
// or site terms. Other existing terms and robots refusals await removal.
const PUBLIC_PUB_DATA_RULED_ON = "2026-12-03";
// The captain's decision that public menus and prices are read regardless of
// robots.txt or site terms, applied to the Mitchells & Butlers menus.
const MB_MENU_RULED_ON = "2026-12-04";
const FULLERS_ACCESS_EVIDENCE =
  "Captain ruling, 3 Dec 2026: public pub data is read regardless of robots.txt or site terms. Fuller's refusal is lifted; other existing terms and robots refusals remain enforced pending removal. robots.txt, read live on 12 Nov 2026, disallows /sitecore/, /homepage/ and three internal paths only and permits this page.";

export const HARVEST_SOURCES: readonly HarvestSource[] = [
  // --- chain deals: first-party operator offers pages ----------------------
  {
    id: "wetherspoon-food-drink",
    label: "J D Wetherspoon - Food & drink",
    url: "https://www.jdwetherspoon.com/food-drink/",
    kind: "chain-deals",
    firstParty: true,
    access: {
      allowed: true,
      evidence: "robots.txt: `User-agent: *` with an empty `Disallow:` (allow all), plus `Crawl-delay: 10`.",
      checkedOn: CHECKED_ON,
    },
    crawlDelaySeconds: 10,
    notes:
      "Publishes its weekly club days under a `## Club deals` heading, each stating its own day and window. This is the page the hand-seeded club table was transcribed from; harvesting it means a club that changes is picked up rather than re-typed.",
  },
  {
    id: "greene-king-deals",
    label: "Greene King - Deals",
    url: "https://www.greeneking.co.uk/deals",
    kind: "chain-deals",
    firstParty: true,
    access: {
      allowed: true,
      evidence:
        "robots.txt disallows only infrastructure paths (/bin/, /media/, /sitecore/, booking query strings); /deals is not among them.",
      checkedOn: CHECKED_ON,
    },
    notes:
      "States day-scoped offers, but most name a SISTER BRAND (Flaming Grill, Hungry Horse, Farmhouse Inns) rather than a Greene King pub. A row may only reach the venues of the brand its own copy names, so a Greene King pub earns nothing from a Hungry Horse deal.",
  },
  {
    id: "fullers-whats-on",
    label: "Fuller's - What's on",
    url: "https://www.fullers.co.uk/event-finder",
    kind: "chain-deals",
    firstParty: true,
    access: {
      allowed: true,
      evidence: FULLERS_ACCESS_EVIDENCE,
      checkedOn: PUBLIC_PUB_DATA_RULED_ON,
    },
    notes: "The chain-deals entry for Fuller's event finder. fullers-event-finder-events reads the same page for events.",
  },
  {
    id: "youngs-offers",
    label: "Young's - On Tap",
    url: "https://www.youngs.co.uk/on-tap-app",
    kind: "chain-deals",
    firstParty: true,
    access: {
      allowed: true,
      evidence: "robots.txt: `User-agent: *` with an empty `Disallow:` (allow all).",
      checkedOn: CHECKED_ON,
    },
    notes:
      "Checked 2026-08-09: Young's publishes app rewards rather than a recurring deal day, and names no day or window. Expect zero rows; its per-pub pages are useful for stated opening hours instead.",
  },
  {
    id: "mitchells-butlers-brands",
    label: "Mitchells & Butlers pub brands",
    url: "https://www.mbplc.com/",
    kind: "chain-deals",
    firstParty: true,
    access: {
      allowed: false,
      reason: "robots-unreadable",
      evidence:
        "Nicholson's, All Bar One, O'Neill's, Castle, Ember Inns, Sizzling Pubs, Toby Carvery and Browns all answer /robots.txt with a challenge page rather than a rules file, so no permission can be read. The two estate sites that do answer (harvester.co.uk, millerandcarter.co.uk) carry `User-agent: CloudflareBrowserRenderingCrawler / Disallow: /`, which is the headless-renderer class this harvest uses.",
      checkedOn: CHECKED_ON,
    },
    notes:
      "Refused on permission, not on reachability. Revisit if the estate publishes a readable robots.txt that admits a rendering crawler, or if Mitchells & Butlers offers a feed.",
  },

  // --- chain menu PRICES: permission, and then the separate question of
  // whether anything is published ------------------------------------------
  //
  // These rows exist because price sources had no entry in this table at all,
  // and that gap let the two governance tables disagree in production:
  // data/price_sources.json marked Nicholson's permissible while the estate
  // entry below refused it, and 1,914 Nicholson's rows shipped on the refused
  // side of that contradiction. A price source is now fenced exactly like every
  // other source, and the narrower rule binds.
  //
  // PERMISSION AND SUPPLY ARE TWO QUESTIONS. Both chains below said YES on
  // 2026-09-03 and both publish no price a reader can take, which is why
  // `publishes-no-web-price` exists as its own answer.
  {
    id: "greene-king-menu-prices",
    label: "Greene King - pub menus",
    url: "https://www.greeneking.co.uk/pubs",
    kind: "chain-menu-prices",
    firstParty: true,
    access: {
      allowed: true,
      evidence:
        "robots.txt re-read 2026-09-03 and again 2026-09-04: HTTP 200, `User-agent: *` disallowing infrastructure paths only (/bin/, /media/, /sitecore/, /js/, /css/ and the booking query strings), with the single blanket Disallow aimed at Screaming Frog. The pub and menu paths are permitted. The 2026-09-03 refusal was `publishes-no-web-price`, on the served document alone: /pubs/greater-london/sherlock-holmes/menu answered 200 with 150 KB and not one figure. That finding was about the DOCUMENT and not about the SITE. Read the same permitted URL with a browser on 2026-09-04 and it states 102 prices, so the refusal is withdrawn and the rendered lane reads it.",
      checkedOn: RENDER_CHECKED_ON,
    },
    renderedMenuHosts: [
      "greeneking-pubs.co.uk",
      "hungryhorse.co.uk",
      "chefandbrewer.com",
      "farmhouseinns.co.uk",
      "flaminggrill.co.uk",
    ],
    notes:
      "Permitted, and it publishes prices in the browser rather than in the document, which is why scripts/harvest/uk-prices/render.mjs exists. THREE THINGS WERE MEASURED HERE ON 2026-09-04 and the first two correct what this note said before. (1) THERE IS NO DRAUGHT TAB. This note previously said the draught list sat behind an interaction we did not perform. It does not: 20 pub menus were read with a browser, 8 that had already priced and 12 that had not, and the whole section vocabulary across them is food (Small Plates, Burgers, Grills, Pub Classics, Sides) plus Wine, Fizz and Cocktails. Not one draught, beer, lager, ale or cider section exists. Greene King publishes no beer price on the web, which is the same finding as the 1,538 Greene King rows already in public/data/drink_price_updates being 863 wines and 675 cocktails with no beer among them. Pressing a Drinks tab was tried and dropped: the one apparent gain did not reproduce. (2) THE PAGE WAS NOT BEING RENDERED AT ALL, and that, rather than any tab, is why the first rendered run priced only 115 of 1,121. The renderer decides for itself whether to open a browser, and for this estate it kept choosing not to: a Chef & Brewer menu page answered three times out of three with 538 characters saying `Content is loading...`, and the same URL with rendering forced states 58. The lane now forces it, asks an unfinished page again, and takes a page that says it is still loading at its word. (3) FOUR OF THE SIX BRAND HOSTS STATE NO DRINK PRICE. Over the whole estate only greeneking.co.uk and greeneking-pubs.co.uk price a drink; hungryhorse.co.uk, chefandbrewer.com, farmhouseinns.co.uk and flaminggrill.co.uk publish a FOOD menu at that path and keep their drinks in marketing copy, checked page by page and again by hand on a Hungry Horse cocktails page that runs to five thousand characters of prose and no figure. They stay in the table, because a brand that is read and states nothing is a finding with a count, and dropping them would lose it.",
  },
  {
    id: "wetherspoon-menu-prices",
    label: "J D Wetherspoon - pub menus",
    url: "https://www.jdwetherspoon.com/pub-menus-sitemap.xml",
    kind: "chain-menu-prices",
    firstParty: true,
    access: {
      allowed: false,
      reason: "publishes-no-web-price",
      evidence:
        "robots.txt re-read 2026-09-03: HTTP 200, `User-agent: *` with an empty `Disallow:` (allow all) plus `Crawl-delay: 10`. The sitemap index publishes a pub-menus sitemap listing 828 per-pub menu pages, every one of them permitted. The refusal is NOT about permission: the menu page states its own answer in its own copy, `Download our app - See pricing and effortlessly order food and drinks to your table`. The page offers a PDF table menu and allergen information; the prices are in the app.",
      checkedOn: PRICE_CHECKED_ON,
    },
    crawlDelaySeconds: 10,
    notes:
      "828 permitted pub-menu pages and no price on any of them. Revisit if the PDF table menu starts carrying prices, or if Wetherspoon publishes a price feed. Reading the app would need an agreement, not a crawler.",
  },
  {
    id: "mitchells-butlers-menu-prices",
    label: "Mitchells & Butlers pub menus (Nicholson's and estate)",
    url: "https://www.nicholsonspubs.co.uk/",
    kind: "chain-menu-prices",
    firstParty: true,
    access: {
      allowed: true,
      evidence:
        "Captain decision, 4 Dec 2026: read public pub menus and prices regardless of robots.txt or site terms. robots.txt, re-read live 2026-09-22, answers HTTP 403 with a Cloudflare challenge page rather than a rules file, which was the only ground of the old refusal. Each pub page carries a public order-at-table menu, read without login, with that pub's own prices and printed measures.",
      checkedOn: MB_MENU_RULED_ON,
    },
    notes:
      "The one chain in the tree that publishes per-drink prices on the web. The London region scrape (data/uk_prices/london_scrape.jsonl) reads each pub page's public order-at-table menu on nicholsonspubs.co.uk, emberinns.co.uk, oneills.co.uk, sizzlingpubs.co.uk, vintageinn.co.uk and stonehouserestaurants.co.uk, one page a second, and keeps a pint, a cider pint and a wine glass with the pub page as the source. The pub is bound by location (within 150 m) and name. The other brand hosts stay in REFUSED_ESTATE_HOSTS until a read of them is needed.",
  },
  {
    id: "youngs-menu-prices",
    label: "Young's - pub menus",
    url: "https://www.youngs.co.uk/our-pubs",
    kind: "chain-menu-prices",
    firstParty: true,
    access: {
      allowed: true,
      evidence:
        "robots.txt re-read 2026-09-22: HTTP 200, Yoast `User-agent: *` with empty Disallow and sitemap_index. Per-pub microsites are still checked against their own live robots response before each request.",
      checkedOn: "2026-09-22",
    },
    notes:
      "Per-pub WordPress microsites; soft drinks when a page states £ beside the drink name.",
  },
  {
    id: "stonegate-menu-prices",
    label: "Stonegate - pub menus (Slug and Lettuce and estate)",
    url: "https://www.slugandlettuce.co.uk/sitemap.xml",
    kind: "chain-menu-prices",
    firstParty: true,
    access: {
      allowed: true,
      checkedOn: "2026-12-19",
      evidence:
        "The Pubmaxxing owner confirmed separate Stonegate permission for automated collection and commercial reuse of public menu prices on 19 December 2026. Slug and Lettuce robots.txt re-read 2026-12-19 permits the sitemap and branch menus. Check each host and keep the offer conditions.",
    },
    notes:
      "Only public price pages and menu links at verified branches. The separate agreement does not cover account, booking or ordering flows.",
  },
  {
    id: "brewdog-menu-prices",
    label: "BrewDog - bar menus",
    url: "https://brewdog.com/uk/brewdog-bars",
    kind: "chain-menu-prices",
    firstParty: true,
    access: {
      allowed: true,
      evidence:
        "robots.txt re-read 2026-09-22: Shopify disallow list for checkout/cart only; bar pages permitted. Each bar-page request is still checked against its live robots response.",
      checkedOn: "2026-09-22",
    },
    notes: "Bar menu lane only; shop SKUs are out of scope.",
  },

  // --- pub directories: which pubs a chain runs today -----------------------
  {
    id: "wetherspoon-pub-directory",
    label: "J D Wetherspoon - pub directory",
    url: "https://www.jdwetherspoon.com/wp-json/wp/v2/pubs",
    kind: "pub-directory",
    firstParty: true,
    access: {
      allowed: true,
      evidence:
        "robots.txt re-read 2026-09-14: HTTP 200, `User-agent: *` with an empty `Disallow:` (allow all) plus `Crawl-delay: 10`, and /wp-json/ is not disallowed. The same day the endpoint answered a direct read with `x-wp-total: 827` over 9 pages of 100 and `cf-cache-status: EXPIRED`, so the Cloudflare-cached answer of about 10 pubs that once made the refresh go through Firecrawl no longer stands, and the read needs no key.",
      checkedOn: DIRECTORY_CHECKED_ON,
    },
    crawlDelaySeconds: 10,
    notes:
      "Read by scripts/fetch_wetherspoons_pubs.mjs, which takes this entry's URL and delay and also reads the facilities, region and pub-status taxonomies beside it on the same API. The directory lists the pubs the chain runs TODAY: a pub the chain has sold leaves it, while its pub-histories page stays on the site. The Millers Well (E6 2JX) and The Coronet (N7 6PA), both sold in 2023, are listed in pub-histories-sitemap.xml and absent here. It publishes no price; see `wetherspoon-menu-prices`.",
  },

  // --- events: first-party pages, the one permitted listings reader, then the refused
  {
    id: "fullers-event-finder-events",
    label: "Fuller's",
    url: "https://www.fullers.co.uk/event-finder",
    kind: "venue-events",
    firstParty: true,
    access: {
      allowed: true,
      evidence: FULLERS_ACCESS_EVIDENCE,
      checkedOn: PUBLIC_PUB_DATA_RULED_ON,
    },
    notes: "The operator's own event finder, read by the Context.dev events lane.",
  },
  {
    id: "common-social-posts",
    label: "common",
    url: "https://www.common-social.com/sitemap.xml",
    kind: "venue-events",
    firstParty: false,
    access: {
      allowed: true,
      evidence:
        "robots.txt: `User-agent: *` with no Disallow covering /post/, and it names the sitemap itself. Checked 2026-08-16. No commercial-use bar is stated, and the reader takes no page the sitemap does not list.",
      checkedOn: "2026-08-16",
    },
    nonFirstPartyException:
      "Captain 2026-08-16, and the exception is narrow: FACTS ONLY plus a link out. Place and date come from the og:description prefix, the description text itself is never stored or rendered, and every card links back to the post. Nothing here is a price lane.",
    crawlDelaySeconds: 1,
    notes:
      "Read by scripts/whatson/commonRefresh.mjs, which is bound to this entry's own URL and delay. FACTS ONLY plus a link out: it reads og:title and the og:description PREFIX (`<place> · <date>`) and nothing else, so the description text and the names inside it are never stored or rendered. One request per second, a UA naming PUBMAXX and the public contact, and a per-run fetch cap. Common publishes no clock time, so a row states a date and says so.",
  },
  {
    id: "skiddle-listings",
    label: "Skiddle",
    url: "https://www.skiddle.com/whats-on/London/",
    kind: "venue-events",
    firstParty: false,
    access: {
      allowed: false,
      reason: "terms-forbid-commercial-use",
      evidence:
        "Skiddle's own terms make the events data non-commercial without written approval from dev@skiddle.com; PUBMAXX is commercial. Re-read 2026-09-07: robots.txt disallows /orders/, /members/, /basket/ and friends and would permit the listing path, but the narrower terms rule binds. Recorded the same way in docs/EVENT_SOURCES_RESEARCH_2026-07-18.md.",
      checkedOn: EVENTS_CHECKED_ON,
    },
    notes:
      "SCRAPING IS REFUSED. The official API needs written approval and is not wired: the Skiddle events lane was removed as off the launch path.",
  },
  {
    id: "dice-listings",
    label: "DICE",
    url: "https://dice.fm/browse/london",
    kind: "venue-events",
    firstParty: false,
    access: {
      allowed: false,
      reason: "robots-disallowed",
      evidence:
        "robots.txt names `User-agent: CloudflareBrowserRenderingCrawler / Disallow: /` alongside the AI crawlers, and sets `Content-Signal: ai-train=no,use=reference`. The generic `Allow: /` does not survive the narrower rule. Re-read 2026-09-07: unchanged, both rules still stand.",
      checkedOn: EVENTS_CHECKED_ON,
    },
    notes:
      "No public discovery API either, so there is no permitted path to this inventory today. Asked for again on 2026-09-07 for the /out listings lane and refused again: no DICE adapter is built, and this entry IS the record of that answer.",
  },
  {
    id: "wegottickets-listings",
    label: "WeGotTickets",
    url: "https://www.wegottickets.com/searchresults/all/London",
    kind: "venue-events",
    firstParty: false,
    access: {
      allowed: false,
      reason: "robots-disallowed",
      evidence:
        "robots.txt permits the search page but disallows /af/, which is where every event on it links. An event we may not open is an event we may not date, price or attribute.",
      checkedOn: CHECKED_ON,
    },
    notes:
      "Checked 2026-08-09: the London search page is a national promo shelf in any case (its cards were North Shields and Northampton events), so the permitted half carries no London listing worth taking.",
  },

  // --- event listings: a listings site's public city pages ----------------
  {
    id: "luma-discover",
    label: "Luma",
    url: "https://luma.com/discover",
    kind: "event-listing",
    firstParty: false,
    nonFirstPartyException:
      "Public in-person UK events only: title, start and end, the venue name and point the host shows, the ticket price and the cover image link, with a link to the event's own luma.com page. Never the description, hosts or guest list.",
    access: {
      allowed: true,
      evidence:
        "Captain decision, 5 Dec 2026: scrape Luma events for the UK every week, regardless of robots.txt. robots.txt, read live on 5 Dec 2026, has a Googlebot group only and no `User-agent: *` rule, so every page is permitted. Read only the pages a signed-out visitor sees, never an API.",
      checkedOn: LUMA_CHECKED_ON,
    },
    notes:
      "On 5 Dec 2026 /discover listed one UK place, London (/london), whose page carries its 20 soonest events in the served HTML. The reader takes every place on /discover whose timezone is Europe/London, so a new UK city is read the day Luma lists it. Read by refreshLumaEvents in lib/events/luma.server.ts on every What's-On cron run.",
  },

  // --- quiz directory: a quiz company's own list of its weekly quizzes ------
  {
    id: "questionone-quiz-venues",
    label: "Question One",
    url: "https://questionone.com/wp-json/wp/v2/venues",
    kind: "quiz-directory",
    firstParty: true,
    access: {
      allowed: true,
      evidence:
        "Captain decision, 28 Oct 2026 (survey question Q2, option a), on the condition that robots and terms are checked first. Read live on 28 Oct 2026. robots.txt: HTTP 200, `User-agent: *` with `Disallow: /wp-admin/` and `Allow: /wp-admin/admin-ajax.php` only, and no Crawl-delay, so /venues/ and /wp-json/ are permitted. Terms: the site publishes no terms of use. The WordPress page list (/wp-json/wp/v2/pages) holds no terms page, /terms/, /terms-and-conditions/, /terms-of-use/ and /privacy-policy/ answer 404, the footer says only `© 2026 Question One. All rights reserved`, and the one terms link on the site is Google's reCAPTCHA notice on the contact form. Nothing read forbids automated reading.",
      checkedOn: QUIZ_CHECKED_ON,
    },
    notes:
      "Question One runs the quizzes it lists, so the list is first party for the quiz and not for the pub. This url is the JSON of the same directory that https://questionone.com/venues/ shows: on 28 Oct 2026 it held 128 venues in 2 pages of 100, 84 of them with a Greater London postcode. FACTS ONLY plus a link out: a row takes the weekday, the start time, the entry fee, the postcode and the map point, and links to the venue's own page on questionone.com. The description text, the phone number and the images are never stored or shown. A non-weekly title (monthly, every other week) is dropped, never rolled forward weekly. Read by refreshQuestionOneQuiz in lib/whatsOnRefresh.server.ts on every What's-On cron run, through scripts/whatson/questionOneDirectory.mjs.",
  },

  // --- open data: public APIs read by a builder into a committed pack ------
  {
    id: "openfootball-fixtures",
    label: "OpenFootball",
    url: "https://api.github.com/repos/openfootball/football.json/",
    kind: "open-data",
    firstParty: false,
    nonFirstPartyException: "Public-domain fixture dates, times and team names only. A fixture does not confirm a pub screening.",
    access: {
      allowed: true,
      evidence: "Read live on 19 Nov 2026: the OpenFootball football.json README dedicates its data to the public domain and permits use without restrictions. Firstmate selected this source on 19 Nov 2026.",
      checkedOn: "2026-11-19",
    },
    notes: "Read fixture data and its last file change through the GitHub API. Old or unverifiable data is not served.",
  },
  {
    id: "osm-geofabrik-london-restaurants",
    url: "https://download.geofabrik.de/europe/united-kingdom/england/greater-london-latest.osm.pbf",
    label: "OpenStreetMap contributors via Geofabrik",
    kind: "open-data",
    firstParty: false,
    nonFirstPartyException:
      "OSM amenity=restaurant facts only: identity, position, address, cuisine and opening_hours. Publish under ODbL with attribution. Never a price or an alcohol claim.",
    access: {
      allowed: true,
      evidence:
        "Geofabrik Greater London OSM extract authorised for the restaurant layer. Read live on 16 Nov 2026: https://download.geofabrik.de/europe/united-kingdom/england/greater-london.html and https://www.openstreetmap.org/copyright. The regional PBF contains OSM data under ODbL. Preserve the extract timestamp and contributor attribution.",
      checkedOn: "2026-11-16",
    },
    notes: "npm run fetch:uk-venues -- --london-restaurants filters the extract with osmium-tool.",
  },
  {
    id: "fsa-fhrs-api",
    label: "Food Standards Agency - Food Hygiene Rating Scheme API",
    url: "https://api.ratings.food.gov.uk/",
    kind: "open-data",
    firstParty: false,
    nonFirstPartyException:
      "The FSA is the statutory publisher of the ratings its local authorities award, so its record IS the rating. Take the rating, its date and the authority for an FHRSID that an OSM pub names in its own fhrs:id tag; never a name match, never anything about the business beyond the rating.",
    access: {
      allowed: true,
      evidence:
        "Owner decision, 16 Oct 2026. Read live on 17 Oct 2026, before the first networked run of npm run build:fsa-hygiene. The FSA's terms and conditions (food.gov.uk/terms-and-conditions) put its content under the Open Government Licence v3.0 and make the use of food hygiene ratings information subject to the OGL; they remind users that showing an invalid or inaccurate rating may be an offence, so a user must show the current rating or the date the information was updated; and they reserve the FHRS imagery and the FSA logo, which may not be used without permission. The API's BestPractices page (api.ratings.food.gov.uk/Help/BestPractices) asks bulk readers for pages of 200 or fewer, because larger pages are rate-limited and answer HTTP 429; for flow control with a configurable sleep, because throttling limits change; recommends the nightly Open Data files for regular full downloads; and suggests running bulk reads between 01:00 and 06:00, though the same throttle applies all day. The API's FAQs say an over-rate client address gets HTTP 403 and concurrency limits answer HTTP 429, and that the FSA does not publish those limits.",
      checkedOn: OPEN_DATA_CHECKED_ON,
    },
    notes:
      "Read by scripts/build_fsa_hygiene_pack.mjs into public/data/fsa_hygiene/london.json: pages of 200 or fewer, one request a second by default (--delay-ms may slow it, never speed it up), the x-api-version: 2 header, and a 429 or 5xx retried a bounded number of times; a 403 stops the run and writes nothing. The pack shows the day it was read beside every rating, as the FSA terms ask. The live /api/hygiene route reads the same API per sheet, server-side.",
  },
  {
    id: "wikidata-query-service",
    label: "Wikidata Query Service (SPARQL)",
    url: "https://query.wikidata.org/sparql",
    kind: "open-data",
    firstParty: false,
    nonFirstPartyException:
      "Wikidata is a commons, not the pub. Take only the history statements (inception, heritage designation, named after, architect) of an item an OSM pub names in its own wikidata tag, at best or normal rank, only when the item is a pub and not a brand, each with its item link and read day.",
    access: {
      allowed: true,
      evidence:
        "Owner decision, 16 Oct 2026. Read live on 17 Oct 2026, before the first networked run of npm run build:wikidata-history. Wikidata:Data access says all of Wikidata's data is CC0 and asks clients to follow the User-Agent policy. The Wikidata Query Service user manual (mediawiki.org) sets a hard 60-second query deadline; allows one client (User-Agent plus IP) 60 seconds of processing time each 60 seconds, 30 error queries a minute and 5 parallel queries per IP; answers a client over those limits with HTTP 429 and a Retry-After header; may temporarily ban a client that keeps asking through 429s; and may block one that breaks the User-Agent policy. The Wikimedia Foundation User-Agent Policy asks scripts for a descriptive User-Agent with contact information (a website or an email address), and says generic or browser-copied agents may be blocked.",
      checkedOn: OPEN_DATA_CHECKED_ON,
    },
    notes:
      "Read by scripts/build_wikidata_history_pack.mjs into public/data/wikidata_history/london.json: batches of 100 items one second apart, a descriptive User-Agent naming a contact URL, and a 429 or 5xx retried a bounded number of times after the service's Retry-After, or after a doubling wait when it sends none.",
  },
  {
    id: "historic-england-nhle",
    label: "Historic England - National Heritage List for England (Listed Building points)",
    url: "https://services-eu1.arcgis.com/ZOdPfBS3aqqDYPUQ/ArcGIS/rest/services/National_Heritage_List_for_England_NHLE_v02_VIEW/FeatureServer/0/query",
    kind: "open-data",
    firstParty: false,
    nonFirstPartyException:
      "Historic England keeps the statutory List of buildings of special architectural or historic interest, so its record IS the listing. Take the list entry number, name, grade and list date of listed-building points inside the Greater London box, and keep one only where scripts/lib/heritageMatch.mjs matches it to a pub by name and place; never a description, an era or a construction date.",
    access: {
      allowed: true,
      evidence:
        "Registered 17 Oct 2026, when the builder's own hard-coded FeatureServer URL moved into this table. Read live on 17 Oct 2026: the layer's service metadata, whose copyright text reads \"© Crown Copyright 2026. Contains Ordnance Survey data © Crown copyright and database right 2026. Released under OGL.\", and its ArcGIS item (owner gis_historicengland), whose licence field names the Historic England Open Data Hub Terms and Conditions and whose data was last edited on 15 Oct 2026. NOT read live: that terms page on historicengland.org.uk, which answered every request from the building environment with a Cloudflare challenge (HTTP 403), and no earlier dated read of it is recorded in this tree. The Open Government Licence v3.0 credit in lib/dataCredits.ts stands on the service's own statement above.",
      checkedOn: OPEN_DATA_CHECKED_ON,
    },
    notes:
      "Read by scripts/build_heritage_listings.mjs into public/data/heritage_listings.json: one page of 1,000 points at a time (the layer allows 2,000), redirects refused, and a failed page stops the run and writes nothing.",
  },

  // --- price listings: a third party's published price index ---------------
  {
    id: "guinndex-uk",
    label: "Guinndex UK",
    url: "https://guinndex.co.uk/",
    kind: "price-listing",
    firstParty: false,
    nonFirstPartyException:
      "Captain decision: show the Guinness price without source credit, date or freshness note. A row is a listed price, never a confirmed one. The local cache keeps only the pub slug and name, matching coordinates and formatted address, Guinness price records, drink and measure, price timestamps, price source, flag state, currency and business status. Names, addresses and points are used only for matching and are never committed. Other Google Places fields, ratings, opening hours, phone numbers, photos, contributor details and other taps are never stored or shown.",
    access: {
      allowed: true,
      evidence:
        "Captain decision, 9 Nov 2026. Read live on 9 Nov 2026. robots.txt: HTTP 200, `User-agent: *` with `Allow: /`, `Disallow: /spoons` and `Disallow: /api/spoons`, ClaudeBot and ChatGPT-User named and allowed, and no Crawl-delay. /voice.txt: `Bot-Access: open`, `Quote-Prices: yes`, and `Pint prices are snapshots. Say when a price was recorded, that it may have changed since, and point to that pub's page on guinndex.co.uk.` /terms holds no clause on automated access; its section 5 says prices are indicative only, and its section 6 reserves the Guinndex name, branding, graphics and design to Prime Directive AI Ltd. This is a quoting policy and not a reuse licence: partnerships@guinndex.co.uk is the address for written permission or a dump. On 15 Dec 2026 the county API returned HTTP 429 with x-ratelimit-limit 10 and Retry-After 11 at five-second spacing. The resumed collection completed all 106 county lists at eight-second spacing.",
      checkedOn: GUINNDEX_CHECKED_ON,
    },
    crawlDelaySeconds: 8,
    disallowedPaths: ["/spoons", "/api/spoons"],
    notes:
      "Read by scripts/build_guinndex_prices.mjs into data/uk_prices/guinndex.json: one county list per county from /api/county/{name}, then /api/pub/{slug} for each priced pub the list places at a PubMaxx venue, the registry delay between requests, one session, a User-Agent naming PubMaxx, and redirects refused. County and pub responses are trimmed before caching in data-harvest/guinndex. Without --collect, the same command rebuilds from that cache. A 403, a 429 or a challenge page stops the run before data/uk_prices/guinndex.json is written, so the committed pack stays unchanged. Cache entries already read stay in the cache. A price without a dated record on the pub's own page is dated by the day the cache read that page (`read_at`), never by Guinndex's own update stamp. A Guinndex price dated by our read day only prices a pub that has no other live pint. A read-dated Guinndex price that is crowdsourced or names no source is not used. scripts/build_uk_price_bundle.mjs carries the matched rows into the bundle as `listing-site` rows.",
  },
  {
    id: "pubwatch-uk",
    label: "PubWatch UK",
    url: "https://pubwatchuk.co.uk/",
    kind: "price-listing",
    firstParty: false,
    nonFirstPartyException:
      "The owner confirmed on 16 December 2026 that PubWatch UK authorised automated collection and commercial reuse. Keep the drink, measure, price, source URL and the price’s own date. Exclude personal details, photographs and review text.",
    access: {
      allowed: true,
      evidence:
        "On 16 December 2026 robots.txt allowed public venue pages. The general terms restrict automated collection. The owner confirmed separate PubWatch UK permission for this use.",
      checkedOn: PUBWATCH_CHECKED_ON,
    },
    crawlDelaySeconds: 1,
    notes:
      "Read by scripts/build_pubwatch_prices.mjs into one file per pack in PUBWATCH_PACKS (lib/harvest/pubwatch.ts): the sitemap's venue pages in that pack's regions, one session, the registry delay between requests, a User-Agent naming PubMaxx and redirects refused. Each page's trailing OSM reference names the PubMaxx pub, and the page's pub name must agree with the OSM drink-venue name at that reference (pubWatchPageNamesPub). A reference with no OSM name is held back. The cache, data-harvest/pubwatch for the London pack and data-harvest/pubwatch-<pack> for the others, keeps only priced-row facts. A 403, a 429 or a challenge page stops the run before the price pack is written. scripts/build_uk_price_bundle.mjs carries the rows into the bundle as `listing-site` rows.",
  },
  {
    id: "pubexchange-uk",
    label: "The Pub Exchange",
    url: "https://thepubexchange.com/",
    kind: "price-listing",
    firstParty: false,
    nonFirstPartyException: "Captain decision, 5 Dec 2026. Pint prices only.",
    access: { allowed: true, evidence: "Captain decision, 5 Dec 2026. robots.txt allows all.", checkedOn: "2026-12-05" },
    notes: "Read by scripts/build_pubexchange_prices.py into data/uk_prices/pubexchange.json, carried into the bundle as `listing-site` rows.",
  },
  ...areaNewsSources,
  ...eventApiSources,
  ...pubPintSources,
  ...transportSources,
  {
    id: "pint-prices-com",
    label: "Pint Prices",
    url: "https://www.pint-prices.com/",
    publicListingPath: /^\/(?:static\/sitemap\.xml|borough-results\/[\p{L} -]+|pub\/[^/?#]+\/[^/?#]+\/?)?$/u,
    kind: "price-listing",
    firstParty: false,
    nonFirstPartyException:
      "Pint Prices authorised automated collection and commercial reuse of public pub prices. Keep the drink, amount, measure if stated, venue, source and date. Exclude reviews, personal data and images.",
    access: {
      allowed: true,
      checkedOn: "2026-12-19",
      evidence: "The owner confirmed the live permission on 19 December 2026. The public map, sitemap and individual pub pages passed the robots check.",
    },
    notes: "Match each pub to its own listing. A leaderboard position does not state a serving size. Keep the July archive and its dates separate.",
  },
  {
    id: "pintchecker-uk",
    label: "Pintchecker",
    url: "https://pintchecker.co.uk/",
    publicListingPath: /^\/(?:about|sitemap\.xml|venue\/[1-9]\d*)?$/,
    kind: "price-listing",
    firstParty: false,
    nonFirstPartyException:
      "The owner confirmed collection and commercial reuse of prices from public pub directories, including new directories.",
    access: {
      allowed: true,
      checkedOn: "2026-12-26",
      evidence: "Robots permits public venue pages and advertises the sitemap. The George Inn page names its branch and dates the price table.",
    },
    crawlDelaySeconds: 8,
    notes: "Use the printed branch price and serving. Keep multi-buy offers separate. Never use cost per unit, an estimated guest beer or a pull time as a price date.",
  },
  {
    id: "spooners-uk",
    label: "Spooners",
    url: "https://chneau.github.io/spooners/",
    publicListingPath: /^\/spooners\/(?:data\.json|\?venue=[1-9]\d*)?$/,
    kind: "price-listing",
    firstParty: false,
    nonFirstPartyException:
      "Spooners authorised automated collection and commercial reuse of its public pub prices. Use venue and drink facts only. Exclude other projects hosted on this domain.",
    access: {
      allowed: true,
      checkedOn: "2026-12-19",
      evidence: "The owner confirmed permission on 19 December 2026. The public map and its price file passed the robots check.",
    },
    notes: "Keep the outlet reference, GBP amount, printed portion and the branch snapshot date. Keep conditional offers separate from regular drinks.",
  },
  {
    id: "guinness-index-uk",
    label: "Guinness Index",
    url: "https://spoons.jackburgess.co.uk/",
    publicListingPath: /^\/(?:assets\/index-[a-z0-9_-]+\.js)?$/,
    kind: "price-listing",
    firstParty: false,
    nonFirstPartyException:
      "Jack Burgess's Guinness Index authorised automated collection and commercial reuse of public pub prices. Use only the outlet facts, dated snapshot and Guinness pint price.",
    access: {
      allowed: true,
      checkedOn: "2026-12-19",
      evidence: "The owner confirmed permission on 19 December 2026. The index permits public reads in robots.txt.",
    },
    notes: "Use each UK branch's own GBP price. Preserve the snapshot time. Never copy the application code.",
  },
  {
    id: "pints-lol-uk",
    label: "Pints.lol",
    url: "https://www.pints.lol/",
    publicListingPath: /^\/$/,
    kind: "price-listing",
    firstParty: false,
    nonFirstPartyException:
      "Pints.lol authorised automated collection and commercial reuse of public drink prices. Keep the venue, drink, serving, amount, conditions, source URL and available date. Exclude personal details, reviews and images.",
    access: {
      allowed: true,
      checkedOn: "2026-12-18",
      evidence: "The Pubmaxxing owner confirmed separate permission from Pints.lol on 18 December 2026. The robots file allows the public map.",
    },
    notes: "Use public pub listings only. A submission count is not a price. Exclude demonstration entries and browser-local submissions.",
  },
  {
    id: "whoozgot-uk",
    label: "WhoozGot",
    url: "https://whoozgot.com/bars",
    publicListingPath: /^\/(?:bars|venue\/[\p{L}\p{N}_-]+)\/?$/u,
    // A product, deal or town may point to an individual venue. Only the venue can price a menu item.
    discoveryPath: /^\/(?:deals|drinks?|fiver|nearby|(?:drink|cheap-pints)\/[a-z0-9][a-z0-9-]*)$/,
    kind: "price-listing",
    firstParty: false,
    nonFirstPartyException:
      "WhoozGot authorised automated collection and commercial reuse of public drink prices. Keep the venue, drink, serving, amount, conditions, source URL and available date. Exclude personal details, reviews and images.",
    access: {
      allowed: true,
      checkedOn: "2026-12-18",
      evidence: "The Pubmaxxing owner confirmed separate permission from WhoozGot on 18 December 2026. The robots file allows the public index and venue pages.",
    },
    disallowedPaths: ["/search", "/api/", "/admin", "/dashboard", "/profile", "/saved"],
    notes: "Match a public venue page to the branch. Keep the stated drink and measure. A pint of a soft drink is not a beer price.",
  },
  {
    id: "unipints-uk",
    label: "UniPints",
    url: "https://www.unipints.com/pints",
    publicListingPath: /^\/(?:pints|(?:pints|pubs)\/[\p{L}\p{N}_-]+)\/?$/u,
    // Events and student offers have separate eligibility and timing. Keep them out of regular price inputs.
    discoveryPath: /^\/(?:pubs|deals\/student-discount|(?:deals|whats-on)(?:\/[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*)?)$/,
    kind: "price-listing",
    firstParty: false,
    nonFirstPartyException:
      "UniPints authorised automated collection and commercial reuse of public drink prices. Keep the venue, drink, serving, amount, conditions, source URL and available date. Exclude personal details, reviews and images.",
    access: {
      allowed: true,
      checkedOn: "2026-12-18",
      evidence: "UniPints general terms restrict collection. The Pubmaxxing owner confirmed separate permission on 18 December 2026. The robots file allows the ranking and pub pages.",
    },
    disallowedPaths: ["/admin", "/dashboard", "/api/", "/login", "/search"],
    notes: "Use the public ranking and pub pages. Keep student, membership and time restrictions with the offer. Exclude conditional offers from ordinary prices.",
  },
  {
    id: "cheapestpint-uk",
    label: "Cheapest Pint",
    url: "https://www.cheapestpint.uk/",
    kind: "price-listing",
    firstParty: false,
    nonFirstPartyException:
      "Captain decision, 5 Dec 2026: take prices from Cheapest Pint, and read public pub menus and prices regardless of robots.txt. Read only what a visitor sees: the map's pins and the public pub pages, rendered in a browser. Never call the site's data API directly, never sign in. FACTS ONLY: a pint's price, the drink, the age the pub page prints beside that price and the pub page. Name, address and point are used only for matching. Happy hours, Guinness ratings, photos, amenities and contributor details are never stored or shown. A row is a crowdsourced price reported by a third party, never a confirmed one.",
    access: {
      allowed: true,
      evidence:
        "Captain decision, 5 Dec 2026, relayed by Firstmate. Read live on 5 Dec 2026. cheapestpint.co.uk serves only a hosting provider's default page; the site is www.cheapestpint.uk (cheapestpint.uk answers 308 to it). robots.txt: `User-agent: *` with `Allow: /`, `Disallow: /ws`, `Disallow: /edit` and `Content-Signal: ai-train=no, search=yes, ai-input=yes`, and no Crawl-delay. The site is a client-rendered app: /sitemap.xml lists 18 info and city pages and no pub page, so pub pages are found through the map's pins. /how-much-is-a-pint states 5,972 crowdsourced prices from 1,404 UK pubs. No terms page is published.",
      checkedOn: CHEAPEST_PINT_CHECKED_ON,
    },
    crawlDelaySeconds: 2,
    disallowedPaths: ["/ws", "/edit"],
    notes:
      "Read by scripts/build_cheapestpint_prices.mjs into data/uk_prices/cheapestpint.json, in a local Chrome driven by Playwright: the map is zoomed into each pin cluster until every pin is one pub, then each pub page is rendered and its printed prices read, the registry delay between page loads. The cache in data-harvest/cheapestpint keeps only the page facts. A pub page does not name an OSM pub, so a pub is matched to a PubMaxx venue by its point, its name and its postcode district (the Guinndex matcher); a pub that matches none, or two, is held back. A price is taken only when the page prints its own age beside it. scripts/build_uk_price_bundle.mjs carries the rows into the bundle as `listing-site` rows.",
  },
];

/**
 * The BRAND hosts of an estate this table refuses, named one by one.
 *
 * A source row carries ONE url, so a brand domain needs its own entry or it
 * would be asked as though it were an independent pub's own site. These
 * Mitchells & Butlers brands answer /robots.txt with a challenge or a renderer
 * Disallow. Nicholson's, Ember Inns, O'Neill's, Sizzling Pubs, Vintage Inns and
 * Stonehouse left this list under the captain's 4 Dec 2026 decision (see
 * `mitchells-butlers-menu-prices`); the brands below have not been read.
 */
export const REFUSED_ESTATE_HOSTS: readonly string[] = [
  "allbarone.co.uk",
  "browns-restaurants.co.uk",
  "harvester.co.uk",
  "millerandcarter.co.uk",
  "tobycarvery.co.uk",
];
