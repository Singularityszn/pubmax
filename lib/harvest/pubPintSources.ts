import type { HarvestSource } from "./sourceRegistry";

// Pint Tracker covers two currencies. These are its Northern Ireland town tables.
const trackerTowns = [
  "aghacommon", "aldergrove", "antrim", "ardglass", "armagh", "armoy", "arney",
  "ballinamallard", "ballycastle", "ballykinler", "ballymena", "ballynahinch", "balnamore", "banbridge",
  "bangor", "belfast", "bellaghy", "broughshane", "bushmills", "carnlough", "carrickfergus",
  "carrickmore", "carryduff", "castlewellan", "church-bay", "claudy", "cloughoge", "coleraine",
  "comber", "cookstown", "craigavon", "crawfordsburn", "culmore", "derry", "donaghadee",
  "downpatrick", "dromore", "drumbeg", "dundonald", "dungannon", "dunmurry", "enniskillen",
  "fintona", "fivemiletown", "glenavy", "glengormley", "hillsborough", "holywood", "irvinestown",
  "keady", "larne", "limavady", "lisburn", "lisnarrick", "lurgan", "magherafelt",
  "moira", "newcastle", "newry", "newtownabbey", "newtownards", "newtownbutler", "omagh",
  "pettigo", "portadown", "portrush", "portstewart", "randalstown", "rostrevor", "saintfield",
  "saul", "strabane", "templepatrick", "toome", "whitehead",
].join("|");

// UK towns with priced pubs in PinPint’s 27 December index. Town amounts are aggregates.
const pinPintTowns = [
  "belfast", "bournemouth", "cardiff", "carrickfergus", "clady-co-derry", "edinburgh", "enniskillen",
  "exeter", "garrison", "grays", "great-tew", "hilltown", "hornchurch", "huddersfield", "larne",
  "leicester", "loanhead", "london", "magherafelt", "middle-barton", "oswestry", "peebles", "penicuik",
  "portrush", "portstewart", "rugby", "uttoxeter", "warrenpoint", "wigston",
].join("|");

// The Belfast and six NI county indexes linked these additional pubs on 28 December 2026.
const getPintDiscoveryPubs = [
  "3-c-s-social-club", "39-gordon-street", "abercorn-bar-off-sales", "academy-sports-club", "amelia-hall",
  "andersonstown-social-club-pd", "annies-bar", "argyle-bar", "badgers", "bangor-civil-defence-club",
  "basil-shiels-bar-and-lounge", "belfast-castle-cafe", "benedicts", "bennigan-s-2", "biddy-duffys", "bittle-s",
  "black-box", "blackbird-3", "bootleggers", "bryansburn-inn-bar-and-grill", "bryson-s-bar", "bullhouse-east",
  "bullitt-hotel", "bureau-by-the-lough", "cabaret-supper-club", "canal-court-hotel", "casement-social-club",
  "cineworld-cinebar-odyssey-pavilion", "city-hibernian-club", "cliftonville-clubhouse-bar-lounge", "common-market",
  "cornerstone", "cosgrove-bar", "criterion-bar-and-coffee-house", "crumlin-star-sports-social-club",
  "culloden-hotel", "cutters-wharf", "daly-s-bar-bistro", "darragh-s-bar", "davitts-bar", "davitts-gac", "denvir-s",
  "devenish-bar", "dominic-vallely", "donegal-celtic-social-club", "donegan-s", "dundela-social-club",
  "dungloe-bar-derry", "falls-bowling-and-lawn-tennis-club", "felons-club", "fountain-lane", "franklins",
  "gallahers-bar", "george-best-city-airport", "glenowen-bar-kitchen", "grace-neill-s-bar", "grace-o-malley-s",
  "grand-central", "granny-annies", "guildhall-taphouse", "hagan-s-bar", "halt", "happy-s-belfast", "hatfield-house",
  "haymarket-belfast", "hearth", "henry-s-2", "hickson-s-point", "hinch-distillery", "home-restaurant", "hop-house",
  "horatio-todd-s", "house-belfast", "inf", "irish-national-foresters-club", "jailhouse", "jenny-watts",
  "keegan-s-bar", "kelly-s-cellars", "lansdowne-hotel", "lavery-s-bar", "leighinmohr-house-hotel",
  "ligoniel-working-mens-club", "madden-s-2", "maddens-bar-grill-antrim", "magee-s", "mahon-s-hotel", "malmaison",
  "margot", "mary-b-s", "mcaleer-s-campsie-bar", "mcbrides-on-the-square", "mcconville-s", "mcenaney-s",
  "mcgintys-bar-guest-inn", "mchugh-s-2", "millar-s-grill-seafood", "millies-public-house-kitchen",
  "minerstown-tavern", "monroe", "morning-star-2", "mourne-seafood-bar", "mulhern-cos-spirit-store",
  "mulligan-s-railway-bar", "muriel-s-cafe-bar", "my-ladys-inn", "nan-rice", "nancy-mulligans", "necarne-arms",
  "ned-s-holywood", "newry-golf-inn", "no-4", "northern-lights", "northern-qtr-belfast-int-airport",
  "novelli-at-city-quays", "oakgrove-bar", "ownies-bar", "parisien", "parlour", "peadar-o-donnell-s",
  "pitchers-restaurant-events-pavilion", "post-house", "pug-uglys", "qub-students-union", "raob-headquarters-club",
  "reids-bar", "revolucion-de-cuba", "rita-s", "robinson-s-3", "rusk-s-bar-and-resautant", "ryan-s-8",
  "sally-s-of-omagh", "sandinos", "sandinos-cafe-bar", "seagoe-hotel", "shamrock-sports-social-club",
  "shantallow-house", "st-michael-s-church", "sweet-afton", "teddy-s-bar-grill", "the-american-bar",
  "the-anchor-bar-complex", "the-bank-bar", "the-barn-bar-country-kitchen", "the-belfast-empire-music-hall",
  "the-belfast-house-bar", "the-bentley-bar", "the-bone-yard", "the-botanic-inn", "the-bowery", "the-bridge-house-3",
  "the-buck-s-head", "the-central-bar-7", "the-charm-inn", "the-chelsea", "the-chester", "the-clifton-public-house",
  "the-corner-house-bar-2", "the-courthouse", "the-crown-liquor-saloon", "the-dark-horse", "the-deer-s-head-2",
  "the-devenish-complex", "the-dirty-duck-alehouse", "the-dirty-onion-and-yardbird", "the-doffer",
  "the-duke-of-york", "the-dundrum-inn", "the-errigle-inn", "the-europa-hotel", "the-garrick-bar",
  "the-hercules-bar", "the-hill-tavern", "the-hillside", "the-hole-in-the-wall-3", "the-horseshoe-2",
  "the-imperial-bar-2", "the-jamaica-inn", "the-jeggy-nettle", "the-john-hewitt", "the-kings-quay",
  "the-laurel-glen-road-house", "the-league", "the-linen-hall-bar", "the-lough-inn-2", "the-mermaid-inn",
  "the-middle-ale", "the-moorings-restaurant-bar", "the-mourne-country-hotel", "the-northern-whig",
  "the-old-inn-crawfordsburn", "the-old-oak-enniskillen", "the-park-bar", "the-pavilion-bar", "the-phoenix",
  "the-phoenix-belfast", "the-plough", "the-points", "the-practitioner", "the-rabbit-hotel", "the-railway-bar-8",
  "the-red-devil-bar", "the-reporter", "the-rock-bar-3", "the-rocking-chair-derry", "the-rose-crown",
  "the-rostrevor-inn", "the-rowallane-inn", "the-royal-bar-shankill", "the-rusty-saddle", "the-second-fiddle",
  "the-spaniard-2", "the-sunflower-bar", "the-thirsty-goat-belfast", "the-tipsy-bird", "the-watson", "the-whitefort",
  "the-woodworkers", "three-sheets-belfast", "tinney-s-bar-the-shirt-factory", "town-square", "tullana-on-the-green",
  "turf-lodge-tennants-associated-the-green-hut", "ulster-sports-club", "union-street-bar", "voodoo",
  "waterfront-hall", "west-belfast-sports-social-club", "wg-s", "woodville-arms",
].join("|");

// Town pages in the 28 December 2026 sitemap with a matching UK pub on the map.
const guinnessMapTowns = [
  "aberdeen", "armagh", "ashby-de-la-zouch", "ashton-under-lyne", "ayr", "banbury", "bangor", "barnard-castle",
  "basildon", "bath", "bedford", "belfast", "bewdley", "bexhill-on-sea", "bexleyheath", "bideford", "bingley",
  "birmingham", "blackpool", "blyth", "bognor-regis", "boldon-colliery", "bolton", "bradford", "braintree",
  "bridgwater", "brighton", "bristol", "brixham", "bruton", "buckingham", "bucknell", "burford", "burton-on-trent",
  "bushmills", "caernarfon", "cambridge", "canterbury", "cardiff", "castlewellan", "chatham", "cheltenham",
  "chester", "chester-le-street", "chesterfield", "chichester", "chislehurst", "coalville", "cobham", "colchester",
  "conwy", "corby", "coventry", "croydon", "darlington", "dartmouth", "deeside", "derby", "doncaster", "downpatrick",
  "dundee", "dunfermline", "durham", "edinburgh", "ellesmere-port", "ely", "enniskillen", "epsom", "exeter",
  "farnham", "folkestone", "frodsham", "gateshead", "gillingham", "glasgow", "godalming", "grantham",
  "grantown-on-spey", "guildford", "halifax", "harrow", "hastings", "hatfield", "haverfordwest", "helston",
  "high-peak", "holyhead", "horley", "horsham", "hove", "hull", "hyde", "inverness", "kettering",
  "kingston-upon-thames", "knaresborough", "knutsford", "leeds", "leicester", "lincoln", "linlithgow", "liverpool",
  "london", "longfield", "loughton", "ludlow", "lyme-regis", "lymm", "maidstone", "manchester", "margate",
  "middlesbrough", "milton-keynes", "minehead", "morpeth", "nantwich", "newcastle", "newcastle-upon-tyne", "newport",
  "newton-le-willows", "northwich", "norwich", "nottingham", "oldham", "oxford", "paisley", "perth", "pinner",
  "plymouth", "poole", "portrush", "preston", "pwllheli", "reading", "rhayader", "rhyl", "richmond", "ripley",
  "rochester", "rugby", "rye", "saint-leonards-on-sea", "seaham", "sedbergh", "sheffield", "shrewsbury", "skipton",
  "solihull", "southampton", "southport", "southsea", "spalding", "st-albans", "st-andrews", "stafford", "stockport",
  "stoke-on-trent", "stratford-upon-avon", "sunderland", "swadlincote", "swansea", "swindon", "thatcham",
  "tonbridge", "torpoint", "troon", "twickenham", "upminster", "wallasey", "walton-on-thames", "warrington",
  "warwick", "wembley", "west-malling", "weymouth", "whitstable", "wilmslow", "windermere", "windsor", "winsford",
  "wolverhampton", "woodstock", "wrexham", "york",
  // Further UK towns matched by postcode, street and venue.
  "ashford", "battle", "bournemouth", "bridport", "broadway", "bury-saint-edmunds", "chipping-norton", "corwen",
  "crackington-haven", "craigavon", "derry", "dolgellau", "driffield", "edenbridge", "fowey", "harwich", "holywood",
  "houghton-le-spring", "ipswich", "isle-of-bute", "isle-of-islay", "llanfairfechan", "normanton", "padstow",
  "royal-hillsborough", "saint-helens", "scarborough", "stroud", "wadebridge", "wakefield", "washington",
  "waterlooville", "worcester",
  // UK localities in the sitemap. A matching town name alone cannot identify a branch.
  "abertillery", "accrington", "altrincham", "antrim", "askam-in-furness", "ballycastle", "ballymena", "barnet",
  "bedlington", "bellshill", "blackburn", "braunton", "brentford", "bridgnorth", "brigg", "broadstairs", "bude",
  "caldicot", "callington", "church-stretton", "clacton-on-sea", "clitheroe", "coleshill", "crumlin", "cupar",
  "dorchester", "dudley", "dungannon", "faversham", "flint", "frome", "gatwick", "glastonbury", "gloucester",
  "gloucestershire", "gravesend", "hamilton", "haywards-heath", "hereford", "hounslow", "hunstanton", "ivybridge",
  "kingsbridge", "lancaster", "larbert", "leamington-spa", "lewes", "lisburn", "llangollen", "llanidloes",
  "lytham-saint-annes", "machynlleth", "malmesbury", "market-rasen", "marlborough", "maryport", "millom", "mold",
  "musselburgh", "neath", "newark", "newtownards", "northampton", "nr-swindon", "penrith", "penzance", "pitlochry",
  "portree", "prescot", "ramsgate", "rhosneigr", "rochdale", "rossendale", "rotherham", "royal-tunbridge-wells",
  "sevenoaks", "shaftesbury", "sidcup", "sittingbourne", "south-shields", "sowerby-bridge", "stalybridge",
  "stansted", "stonehaven", "strabane", "sutton-coldfield", "swanage", "tarporley", "towcester", "trowbridge",
  "tunbridge-wells", "uckfield", "walsall", "wirral", "wokingham", "yeovil",
].join("|");

const publicReport = {
  kind: "price-listing", firstParty: false,
  nonFirstPartyException: "The owner confirmed automated collection and commercial reuse of public UK pub price facts.",
  access: {
    allowed: true, checkedOn: "2026-12-25",
    evidence: "The public price pages passed the robots check. No profiles, personal details, reviews or media.",
  },
} as const;

// Only the reviewed London branch pages carry prices. No city summaries or profiles.
const centmapBars = [
  "simmons-b6e9ffd9", "the-beehive-bar-and-restaurant-f85c1e6f", "the-black-dog-7380a3a8",
  "the-gladstone-arms-e52c27de", "the-greyhound-peckham-d1ba3220",
  "the-jolly-gardners-a14da1f5", "the-market-porter-4aeb1ee4", "the-rosy-hue-48dc85d2",
  "the-volunteer-0e4bf0a9", "the-walrus-bar-f87292c4", "the-white-heart-southwark-0fb0b7eb",
  "thirst-bar-3ca90cc7", "ye-grapes-763d0dd3",
].join("|");

export const pubPintSources: readonly HarvestSource[] = [
  {
    id: "guinndex-ie", label: "The Guinndex", url: "https://guinndex.ai/",
    kind: "price-listing", firstParty: false, crawlDelaySeconds: 8,
    publicListingPath: /^\/pub\/[a-z0-9]+(?:-[a-z0-9]+)*$/,
    nonFirstPartyException: "The owner confirmed collection and reuse of individual public price facts. Keep the pub link and the price update date.",
    access: {
      allowed: true, checkedOn: "2026-12-31",
      evidence: "The public pub pages passed the robots check. The publisher permits price quotes in voice.txt.",
    },
    notes: "Use the dated Guinness pint at the matched Irish pub. Exclude nearby pubs, averages, earlier prices and activity feeds.",
  },
  {
    id: "pubhub-ie", label: "PubHub", url: "https://pubhub.ie/",
    kind: "price-listing", firstParty: false,
    publicListingPath: /^\/county\/[a-z]+(?:-[a-z]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*\/\?tab=prices$/,
    nonFirstPartyException: "The owner confirmed automated collection and commercial reuse of public directory price facts.",
    access: {
      allowed: true, checkedOn: "2026-12-31",
      evidence: "The public price tabs passed the robots check. No signed-in pages, reviews or profiles.",
    },
    notes: "Use the date on the matched pub's Guinness price ticket. Exclude the index and unpriced tickets.",
  },
  {
    ...publicReport, id: "centmap", label: "Centmap",
    url: "https://centmap.app/london/bars",
    publicListingPath: new RegExp(`^/london/bars/(?:${centmapBars})$`),
    access: {
      allowed: true, checkedOn: "2026-12-28",
      evidence: "The owner confirmed automated collection and commercial reuse of public UK price listings. These pages passed the robots check.",
    },
    notes: "Use the dated regular menu for the matched London venue. Exclude summary cards, unpriced happy hours and ambiguous servings.",
  },
  {
    ...publicReport, id: "guinness-map-uk", label: "The Guinness Map",
    url: "https://www.theguinnessmap.com/", publicListingPath: /^\/guinness-reviews\/[a-z0-9-]+$/,
    discoveryPath: new RegExp(`^/(?:sitemap[.]xml|cheapest-guinness-in/city/(?:${guinnessMapTowns}))$`),
    notes: "Only a named UK branch with the same GBP pint price on its page and dated individual Guinness report.",
  },
  {
    ...publicReport, id: "getpint-ni", label: "GetPint",
    url: "https://www.getpint.ie/", publicListingPath: /^\/pub\/the-wild-duck$/,
    discoveryPath: new RegExp(`^/(?:sitemap[.]xml|city/belfast|county/(?:antrim|armagh|derry|down|fermanagh|tyrone)|pub/(?:${getPintDiscoveryPubs}))$`),
    notes: "Use the approved Harp report at Portglenone only. Require the same GBP price and date on the pub page.",
  },
  {
    ...publicReport, id: "pubscene-uk", label: "PubScene",
    url: "https://pubscene.co.uk/", publicListingPath: /^\/(?:towns\/(?:southampton|poole)|pubs\/stags-head-southampton-219989)$/,
    discoveryPath: /^\/pubs\/the-barking-cat-alehouse-poole-1353073$/,
    notes: "Match only the dated Stags Head menu and Barking Cat reports to their food hygiene identifiers.",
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
    // County averages and the national index can lead to towns, but cannot price a pub.
    discoveryPath: /^\/(?:pubs\/county\/(?:antrim|armagh|derry|down|fermanagh|tyrone)|cheapest-pint\/northern-ireland)$/,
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
