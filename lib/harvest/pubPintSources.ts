import type { HarvestSource } from "./sourceRegistry";

// Pint Tracker covers two currencies. These are its Northern Ireland town tables.
const trackerTowns = [
  "aghacommon", "aldergrove", "antrim", "ardglass", "armagh", "arney", "ballinamallard",
  "ballycastle", "ballykinler", "ballymena", "ballynahinch", "banbridge", "bangor", "belfast",
  "bellaghy", "broughshane", "carnlough", "carrickfergus", "carrickmore", "carryduff", "claudy",
  "cloughoge", "comber", "cookstown", "craigavon", "crawfordsburn", "culmore", "derry",
  "donaghadee", "dromore", "drumbeg", "dundonald", "dungannon", "dunmurry", "enniskillen",
  "fintona", "fivemiletown", "glengormley", "hillsborough", "holywood", "irvinestown", "keady",
  "larne", "limavady", "lisburn", "lisnarrick", "lurgan", "magherafelt", "moira",
  "newcastle", "newry", "newtownabbey", "newtownards", "newtownbutler", "omagh", "pettigo",
  "portadown", "portrush", "randalstown", "rostrevor", "saintfield", "saul", "strabane",
  "templepatrick", "toome", "whitehead",
].join("|");

// UK towns with priced pubs in PinPint’s 27 December index. Town amounts are aggregates.
const pinPintTowns = [
  "belfast", "bournemouth", "cardiff", "carrickfergus", "clady-co-derry", "edinburgh", "enniskillen",
  "exeter", "garrison", "grays", "great-tew", "hilltown", "hornchurch", "huddersfield", "larne",
  "leicester", "loanhead", "london", "magherafelt", "middle-barton", "oswestry", "peebles", "penicuik",
  "portrush", "portstewart", "rugby", "uttoxeter", "warrenpoint", "wigston",
].join("|");

const publicReport = {
  kind: "price-listing", firstParty: false,
  nonFirstPartyException: "The owner confirmed automated collection and commercial reuse of public UK pub price facts.",
  access: {
    allowed: true, checkedOn: "2026-12-25",
    evidence: "The public price pages passed the robots check. No profiles, personal details, reviews or media.",
  },
} as const;

export const pubPintSources: readonly HarvestSource[] = [
  {
    ...publicReport, id: "guinness-map-uk", label: "The Guinness Map",
    url: "https://www.theguinnessmap.com/", publicListingPath: /^\/guinness-reviews\/[a-z0-9-]+$/,
    discoveryPath: /^\/sitemap\.xml$/,
    notes: "Only a named UK branch with the same GBP pint price on its page and dated individual Guinness report.",
  },
  {
    ...publicReport, id: "getpint-ni", label: "GetPint",
    url: "https://www.getpint.ie/", publicListingPath: /^\/pub\/the-wild-duck$/,
    discoveryPath: /^\/(?:sitemap\.xml|city\/belfast|county\/(?:antrim|armagh|derry|down|fermanagh|tyrone))$/,
    notes: "Use the approved Harp report at Portglenone only. Require the same GBP price and date on the pub page.",
  },
  {
    ...publicReport, id: "pubscene-uk", label: "PubScene",
    url: "https://pubscene.co.uk/", publicListingPath: /^\/(?:towns\/southampton|pubs\/stags-head-southampton-219989)$/,
    notes: "Use the dated university pub menu in the Southampton pint table. Check its food hygiene identifier.",
  },
  {
    id: "pintindex-uk",
    label: "PintIndex",
    url: "https://www.pintindex.co.uk/pint-prices",
    publicListingPath: /^\/(?:pint-prices|pubs\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/,
    kind: "price-listing",
    firstParty: false,
    nonFirstPartyException:
      "The owner confirmed automated collection and commercial reuse of public UK directory prices. Exclude profiles, reviews and media.",
    access: {
      allowed: true, checkedOn: "2026-12-20",
      evidence: "The owner confirmed permission for public price pages. The directory and individual pub routes passed the robots check.",
    },
    notes: "Match the named pint to the same pub, product and GBP price on its listing card. Keep the printed age and the earliest day separately.",
  },
  {
    id: "london-pint-finder",
    label: "London Pint Finder",
    url: "https://londonpintfinder.com/",
    publicListingPath: /^\/pub\/[a-z0-9-]+-(?:node|way|relation)[1-9]\d*\/$/,
    // The manual listing has no OSM ID. Neither page can supply a map price.
    discoveryPath: /^\/(?:happy-hour|pub\/the-roundabout-manualroundabout-old-street)\/$/,
    kind: "price-listing",
    firstParty: false,
    nonFirstPartyException:
      "The owner confirmed automated collection and commercial reuse of public UK price pages. Keep individual price facts only.",
    access: {
      allowed: true, checkedOn: "2026-12-20",
      evidence: "Permission confirmed for this directory on 20 December 2026. The public pub pages passed the robots check.",
    },
    notes: "Use published menu prices. Never scale a bottle to a pint. Undated pint headlines can only fill a gap.",
  },
  {
    id: "pint-tracker-ni",
    label: "Pint Tracker",
    url: "https://www.pinttracker.com/pubs/northern-ireland",
    publicListingPath: new RegExp("^/(?:pubs/(?:northern-ireland|" + trackerTowns + ")|cheapest-pint/belfast)$"),
    kind: "price-listing",
    firstParty: false,
    nonFirstPartyException:
      "The owner confirmed written permission for automated collection and commercial reuse of public UK prices. Exclude profiles, reviews, scores and media.",
    access: {
      allowed: true, checkedOn: "2026-12-20",
      evidence: "Written permission confirmed on 20 December 2026. The public Northern Ireland GBP tables passed the robots check.",
    },
    notes: "Use the dated GBP pint row for the matched pub. Preserve the submission or reconfirmation timestamp and keep the page read time separate.",
  },
  {
    id: "pinpint-uk",
    label: "PinPint",
    url: "https://pinpint.io/pint-prices/",
    publicListingPath: /^\/pint-prices\/(?:pub\/[a-z0-9-]+-osm[nwr]\d+\/)?$/,
    discoveryPath: new RegExp(`^/pint-prices/(?:${pinPintTowns})/$`),
    kind: "price-listing",
    firstParty: false,
    nonFirstPartyException:
      "The owner confirmed the project exception for automated price collection and commercial reuse. Exclude profiles, reviews, scores and media.",
    access: {
      allowed: true, checkedOn: "2026-12-20",
      evidence: "Permission confirmed for the public UK listings on 20 December 2026. The public price routes passed the robots check.",
    },
    notes: "Keep the age of each named drink separate from a single-report pint headline. Exclude aggregates and prices in other currencies.",
  },
  {
    id: "out-in-chester",
    label: "Out In Chester",
    url: "https://outinchester.com/prices",
    publicListingPath: /^\/(?:prices|venues\/[a-z0-9]+(?:-[a-z0-9]+)*)$/,
    kind: "price-listing",
    firstParty: false,
    crawlDelaySeconds: 4,
    nonFirstPartyException: "The owner approved automated collection and commercial reuse of public UK price listings. Only the public price index and individual venue prices are in scope. Exclude accounts, profiles, photographs, comments and reviews.",
    access: {
      allowed: true,
      checkedOn: "2026-12-26",
      evidence: "Owner authorisation for public UK pub prices. The live robots file permitted /prices. Check each venue route separately and stop on any denial.",
    },
    notes: "Retain the read date for undated menu photos. Only fill gaps. Exclude offers and require an explicit pint for beer comparisons.",
  },
];
