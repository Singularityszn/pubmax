// Share the names between robots.txt and the request rule. The Extended
// tokens only control reuse by their providers, not ordinary search crawls.
export const RESTRICTED_CRAWLERS = [
  "meta-externalagent", "meta-webindexer", "Amazonbot", "Bytespider", "ShapBot",
  "Applebot", "Applebot-Extended", "Google-Extended", "GoogleOther", "CCBot",
  "GPTBot", "ChatGPT-User", "OAI-SearchBot", "ClaudeBot", "Claude-User",
  "Claude-SearchBot", "anthropic-ai", "PerplexityBot", "Perplexity-User",
  "ExaSearchBot", "ExaUser", "YouBot", "cohere-ai", "DeepSeekBot", "MistralAI-User",
  "AhrefsBot", "AhrefsSiteAudit", "DotBot", "MJ12bot", "SemrushBot", "SERankingBacklinksBot",
];

// Next matches the entire header and does not accept RegExp flags.
const names = RESTRICTED_CRAWLERS.join("|").toLowerCase()
  .replace(/[a-z]/g, (letter) => `[${letter}${letter.toUpperCase()}]`);

export const crawlerAccessRule = {
  source: "/((?!robots\\.txt$|terms$).*)",
  has: [{ type: "header", key: "user-agent", value: `.*\\b(?:${names})\\b.*` }],
  destination: "/terms/automated-access",
};
