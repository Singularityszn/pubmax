// Extended tokens control model reuse separately from ordinary search.
// Google-Extended is absent on purpose: the same token stops Gemini answers
// from citing our pages, and Google has no training-only refusal yet.
export const RESTRICTED_CRAWLERS = [
  "meta-externalagent", "Amazonbot", "Bytespider", "ShapBot",
  "Applebot-Extended", "GoogleOther", "CCBot",
  "GPTBot", "ClaudeBot", "anthropic-ai", "cohere-ai", "DeepSeekBot",
  "AhrefsBot", "AhrefsSiteAudit", "DotBot", "MJ12bot", "SemrushBot", "SERankingBacklinksBot",
];

// A claimed search identity never grants access or exempts a request from a limit.
const answerEngines = [
  "OAI-SearchBot", "ChatGPT-User", "Claude-SearchBot", "Claude-User",
  "PerplexityBot", "Perplexity-User", "meta-webindexer", "Applebot",
  "ExaSearchBot", "ExaUser", "YouBot", "MistralAI-User",
];

export const PUBLIC_CARDS = [
  "home-card", "crawl-card", "chaos-card", "city-map-card", "list-card", "pint-card", "year-card",
].map((name) => `/api/${name}`);

function restrict(source, agents) {
  // Next matches the entire header and does not accept RegExp flags.
  const names = agents.join("|").toLowerCase()
    .replace(/[a-z]/g, (letter) => `[${letter}${letter.toUpperCase()}]`);
  return {
    source,
    has: [{ type: "header", key: "user-agent", value: `.*\\b(?:${names})\\b.*` }],
    destination: "/terms/automated-access",
  };
}

const cardNames = PUBLIC_CARDS.map((path) => path.slice("/api/".length)).join("|");
export const crawlerAccessRules = [
  restrict("/((?!robots\\.txt$|terms$).*)", RESTRICTED_CRAWLERS),
  restrict(`/((?:data/|api/(?!(?:${cardNames})$)).*)`, answerEngines),
];
