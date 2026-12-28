#!/usr/bin/env node
// Groups the pure-logic fix commits into bug classes.
//
//   node __tests__/invariants/history/tools/classes.mjs [--unlabelled]
//
// A commit takes the class of the `read` list that names it: those were labelled
// from their diff. Every other commit takes the first class whose `subject` or
// `path` rule matches. A rule label is a guess from the subject line and the file
// names, so the counts are an estimate and "other" holds what no rule reads.
import { readFixCommits } from "./classifyFixes.mjs";

const shas = (text) => text.trim().split(/\s+/);

/** `property` names the file that states the class invariant, or says why none exists. */
const CLASSES = [
  {
    id: "time",
    title: "London time, the clock change and midnight",
    property: "londonTime.property.test.ts",
    read: shas(`0bdb0698d 36f05dd05 169d877dd 188df67da 1aec9a634 0ca133a3f 6c39d12ff b6b30443d 86ab1bc37 01745462a
      725ae09a2 ba3c40a9f cf422ea2f 24e9f9e4d db4861d93 757e76a01 ce35a3fff f5b06476b f7be373fc a7fcaaaba 83ba45728
      ecdadaa07 caa3f007a c052eaa1d 65b4c1d5b e0082fe09 5631a847e 6a2bbd7bf`),
    subject: /\b(midnight|tonight|tomorrow|clock|bst|gmt|time ?zone|last (train|orders)|bank holiday|opening hours|hours|weekday|weekend|small hours|expir|lapse|days? old|stale date)\b/i,
    path: /lib\/(londonWallTime|lastOrders|lastTrain|tfl|planWhen|out\.ts|vibes|openingHours)/,
  },
  {
    id: "selection",
    title: "price selection: newest reading, one price per drink",
    property: "priceSelection.property.test.ts",
    read: shas(`fc2952d29 d3cc40abd 9f1a48fa2 e09281260 45ab59293 e55c26326 405ca413f 74e61f614 ad3ac4e12 2ebcf735b
      f9153113d 0a75b47c2 dc7b40612`),
    subject: /\b(newest|freshest|latest|supersed|same price|one price|headline|own estimate|agree|same (figure|estimate)|beats)\b/i,
    path: /lib\/(priceObservationDate|newestBeerPrice|venuePriceLane|heldPriceEvidence|priceTier)/,
  },
  {
    id: "serving",
    title: "pint serving and drink kind",
    property: "pintServing.property.test.ts",
    read: shas(`5244cf322 e86e6ef66 43c1902f1 ed9046506 59737fa91 9957f2fc2 efe45f075 80e63398f b370e39b1 39fda6021
      24faa4bf4`),
    subject: /\b(half|halves|bottle|can|serving|measure|pints?\b.*\b(only|never)|draught|cider|wine|cocktail|spirit|mixer|food price|sandwich|soft drink|alcohol-free|like with like)\b/i,
    path: /lib\/(comparablePint|beerPintServing|drinkMeasure|nonDrinkMenuItem|priceRowEligibility)/,
  },
  {
    id: "eligibility",
    title: "eligibility: who may appear in a list",
    property: "eligibility.property.test.ts",
    read: shas(`d300e16d3 d586e33f2 0d304df3c 7df2ee4af 9876a0642 6f550d8db 4c4cee610 955b92723 3bb20971e dff3e6c6c
      af5711156 abb2acc70 aa1eab9df ca2a1540e`),
    subject: /\b(exclude|excludes|closed pubs?|former|non-public|private|members|kind filters?|visibility|only (london|pubs)|wrong city|another (city|town)|cross-city|inside a|outside)\b/i,
    path: /lib\/(venueKindFilters|verifiedClosedPubs|nonPublicVenueName)/,
  },
  {
    id: "links",
    title: "links and redirects",
    property: "urlSafety.property.test.ts",
    read: shas(`5a1e88388 2971b4dd7 58f9f5287 3cc6f7b5b 930061f5d 4f9d30f45 e5a4e773f cb06aa787 0cad6fa0b ff007913c
      865385370 721d2ce97 1d2077689 db6173f98`),
    subject: /\b(redirect|deep[- ]?links?|return(s|ing)? to|returnTo|url|href|query string|canonical|origin|share link)\b/i,
    path: /lib\/(authRedirect|nativeDeepLinks|crawlUrl|httpUrl|arrivalWelcome)/,
  },
  {
    id: "limits",
    title: "limits and budgets",
    property: "limits.property.test.ts",
    read: shas(`3adbe6c79 803784926 ff0f8f8ea b372a964c f97ac055b fa75ac92c 87faab6d4 9a3fa5bd4 847d6b203 c5a98aa01
      359f53f7e e807c43fc`),
    subject: /\b(rate[- ]?limit|limiter|budget|quota|allowance|cap\b|throttle|per-ip|spend ceiling)\b/i,
    path: /lib\/(.*RateLimit|.*Budget|rateLimit)/,
  },
  {
    id: "text",
    title: "text normalisation",
    property: "textNormalisation.property.test.ts",
    read: shas(`9a2a965fa f9eeb36be e9fc5daca d8fc74cde 932fb7b17 c0fe2ce34 21bc5b484 9230abb84 35668c390 81ca27f88
      af99b8e4b`),
    subject: /\b(emoji|unicode|apostrophe|accent|truncat|character|punctuation|question mark|capital|case-insensitive|whitespace|slug|normalis|sanitis|escape)\b/i,
    path: /lib\/(textClean|textSlug|mapSearchView)/,
  },
  {
    id: "order",
    title: "list order",
    property: "listOrder.property.test.ts",
    read: shas("47a99dc2b 1ce76fda4 99db69279 24fbd8f23 9ebecaf43 48e20fd64 f18bc5290"),
    subject: /\b(sort|rank(s|ing|ed)?|ahead of|comes first|order of|ordering|nearest first|cheapest first)\b/i,
    path: /lib\/(planGenerationRanking)/,
  },
  {
    id: "rounding",
    title: "rounding and pence",
    property: "rounding.property.test.ts",
    read: shas("b28fa82be ebe8f3652 7c26d69d7 93ee33b09 22abd9d4a 1af21d494"),
    subject: /\b(round(s|ed|ing)? (to|before|up|down|half)|pence|penny|percent|%|decimal|floating|total|sum|split|average|median)\b/i,
    path: /lib\/(splitRoundTab|formatDistance|formatGbp)/,
  },
  {
    id: "stale",
    title: "stale answers and caches",
    property: "none: the fixes are in fetch, storage and service worker code. Only one pure reducer was found.",
    read: shas(`2873cdcbf 170d49a0a 250c46312 b5a16eab1 c20fa200e fc8fa1742 59a4b9322 c0b5d42a2 89e5e26b8 27c95d7f9
      4b6ecadc8 2399f8820 728a70867 0086710b0 2ca2a0f9b`),
    subject: /\b(stale|overtaken|race|cache[ds]?|caching|revision|retry|retries|twice|duplicate (post|send|request)|idempoten|in flight|concurrent|reconnect|offline|outbox|atomic)\b/i,
    path: /lib\/(planMutationOutbox|mapDataRevision|slimShards|venuesSlim|messagesRealtime)/,
  },
  {
    id: "intent",
    title: "Pal, Ask and MCP intent and answer wording",
    property: "none: each fix adds words or a phrase to a list. The record is the rule.",
    read: shas("1c4f523b8 3c1c20248 0b3ceee34"),
    subject: /^fix\((pal|ask|mcp|concierge|voice)\)|\b(pal|pub pal|ask|intent|question|answers?|phrase|wording|says)\b/i,
    path: /lib\/(ask\/|pal|concierge\/|mcp)/,
  },
  {
    id: "data",
    title: "record corrections written in code",
    property: "none: a corrected record has no invariant other than the record.",
    read: shas("62e8f43d0 4aa6094eb 9ede5f6f2"),
    subject: /^fix\((data|venues|menu|harvest)\)|\b(addresses?|coordinates|pins?|menus?|postcode|renamed|misspelt|closure|the [A-Z][a-z]+ (Arms|Inn|Tavern|Head|Lion))\b/,
    path: /lib\/(ukBasePubs|curatedVenueName|venueMenuEnrichment|outerLondonOwnership|venueAliases|ukBaseClubs)/,
  },
  {
    id: "build",
    title: "build, types, tracing and configuration",
    property: "none: tooling is not behaviour.",
    read: shas("656b9c026 73e5cb716 c2fecc7c8"),
    subject: /^fix\((ci|build|perf|lint|types|deps|vercel|test|deadcode)\)|\b(typecheck|types?|lint|tracing|bundle|import|unused|dead code|knip|line count|build|vercel|env|secret|config)\b/i,
    path: /lib\/(.*Tracing|serverEnv|lineCountBaseline|.*Lint)/,
  },
  {
    id: "access",
    title: "access: who may see or do",
    property: "none: the rules live in server routes and row-level security.",
    read: shas("c55a54974 13d67dce3 b7edf1d7e"),
    subject: /^fix\((auth|security|privacy|account|abuse)\)|\b(auth|token|sign[- ]?in|signed[- ]?(in|out)|permission|owner|admin|csrf|forbidden|revok|delet(e|ion)|export|privacy|blocked?|report(ed)?)\b/i,
    path: /lib\/(auth|account|privacy|admin)/,
  },
  {
    id: "identity",
    title: "venue identity and duplicates",
    property: "none: each fix adds a field to a different matcher, so pre-fix code cannot take the test input.",
    read: shas("5ece71f14 cb155968a cd64abb1c"),
    subject: /\b(duplicate|same name|branch|another branch|alias|merge[ds]?|its own pin|by its|matches?|matching|wrong pub|identity)\b/i,
    path: /lib\/(venueAliases|venueMatch|foodHygiene)/,
  },
  {
    id: "outage",
    title: "an outage or an unknown read as a definite answer",
    property: "none: the fixes are in store and route error paths.",
    read: shas("462a472d5 4b709b439 b00b02b13"),
    subject: /\b(outage|unknown|unavailable|fail(s|ed|ing)? (open|closed|soft)|degraded|timed?[- ]?out|503|missing table|could not|cannot answer)\b/i,
    path: /lib\/(storeBackend|apiError)/,
  },
  {
    id: "session",
    title: "client session and tab state machines",
    property: "none: browser state.",
    read: shas("bd0e3ecef bd99649f8 319245f0a"),
    subject: /\b(session|tab|sign-out|resume|storage event|another tab|device)\b/i,
    path: /lib\/(.*Session|browserSessionStore|signOutMark)/,
  },
  {
    id: "parse",
    title: "menu and hours text parsing",
    property: "none built.",
    read: shas("ecbefbbaf b1ac467f9 dba2190fa"),
    subject: /\b(pars(e|er|es|ing)|read(s|ing)? (a|the) (menu|board|price)|extract)\b/i,
    path: /lib\/(.*Parser|boardRead|harvest\/printedMeasures)/,
  },
  {
    id: "fence",
    title: "harvest source policy",
    property: "none built.",
    read: shas("53d741ea6 ccc53b3e4 21865e989"),
    subject: /\b(source policy|robots|permission to fetch|fence|allow-?list|registry)\b/i,
    path: /lib\/harvest\/(sourcePolicy|robots|redirectChain|sourceRegistry)/,
  },
  {
    id: "cap",
    title: "caps and paging",
    property: "none built.",
    read: shas("491f28c7c e210488f2 a8f58c874"),
    subject: /\b(before the \d+ cap|page|paging|pagination|limit of|first \d+|truncated list|show more)\b/i,
    path: /a^/,
  },
];

const READ = new Map(CLASSES.flatMap((entry) => entry.read.map((sha) => [sha, entry.id])));

function classOf(commit) {
  const read = READ.get(commit.sha.slice(0, 9));
  if (read) return { id: read, by: "diff" };
  const lib = commit.files.filter((file) => file.startsWith("lib/"));
  const rule = CLASSES.find((entry) => entry.subject.test(commit.subject) || lib.some((file) => entry.path.test(file)));
  return rule ? { id: rule.id, by: "rule" } : { id: "other", by: "rule" };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const pure = readFixCommits().filter((commit) => commit.bucket === "pure logic");
  const labelled = pure.map((commit) => ({ commit, ...classOf(commit) }));
  const rows = [...CLASSES, { id: "other", title: "no rule reads it", property: "" }].map((entry) => {
    const members = labelled.filter((row) => row.id === entry.id);
    const fromDiff = members.filter((row) => row.by === "diff");
    const examples = [...fromDiff, ...members.filter((row) => row.by === "rule")].slice(0, 3).map((row) => row.commit.sha.slice(0, 9));
    return { ...entry, count: members.length, fromDiff: fromDiff.length, examples };
  }).sort((left, right) => right.count - left.count);

  console.log(`${pure.length} pure-logic fix commits, ${labelled.filter((row) => row.by === "diff").length} labelled from the diff, the rest by rule\n`);
  for (const row of rows) {
    console.log(`${String(row.count).padStart(4)}  ${row.id.padEnd(12)} ${row.title}`);
    console.log(`      from diff ${row.fromDiff}; examples ${row.examples.join(" ")}`);
    if (row.property) console.log(`      property: ${row.property}`);
  }
  if (process.argv.includes("--unlabelled")) {
    console.log("\nOTHER");
    for (const row of labelled.filter((entry) => entry.id === "other")) {
      console.log(`${row.commit.sha.slice(0, 9)} ${row.commit.subject.slice(0, 110)} | ${row.commit.files.filter((file) => file.startsWith("lib/")).slice(0, 2).join(",")}`);
    }
  }
}
