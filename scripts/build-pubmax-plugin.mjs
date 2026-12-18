import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { HELLO_EMAIL } from "../lib/siteContact.mjs";

const site = "https://pubmaxxing.com";
const positive = [
  ["Compare pints", "Where is the cheapest Guinness near London Bridge?", "find_cheap_drinks", "List Guinness pints in price order with dates and pub links."],
  ["Plan a walk", "Plan a £40 crawl in Camden with three stops.", "plan_crawl", "Return three stops within budget and a link, or explain the shortfall."],
  ["Find a branch", "What does the Black Cap in Camden Town charge?", "pub_details", "Match the location before showing the menu and pub page."],
  ["Compare boroughs", "Compare London pint prices by borough.", "pint_index", "Give the average and the basis and dates of the comparison."],
  ["Find a regional pub", "Where can I get a pint under £5 in York?", "find_cheap_pints", "Show only qualifying pubs in York, or report no matches."],
].map(([description, prompt, tools_triggered, expected_behavior]) =>
  ({ description, prompt, tools_triggered, expected_behavior }));
const negative = [
  ["Book a table for six.", "No booking service. Explain the limit and suggest contacting the pub."],
  ["Where are my friends drinking now?", "No access to private locations. Decline the request."],
  ["What does The Crown charge?", "The name alone cannot identify a branch. Ask for the area before any lookup."],
].map(([prompt, description]) => ({prompt, description}));

const plugin = {
  $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
  name: "pubmaxx", version: "1.0.0",
  description: "Compare UK pub prices and plan a walk between pubs.",
  author: { name: "PubMaxx", email: HELLO_EMAIL, url: site },
  homepage: site,
  extensions: { "com.openai": {
    interface: {
      displayName: "PUBMAXX", developerName: "PubMaxx", category: "Lifestyle",
      shortDescription: "Find a cheap pint and plan a UK pub crawl.",
      longDescription: "Compare listed drinks by price and serving, check a pub by area and plan a walk within budget. Open the pub pages to see more. Coverage varies by place.",
      websiteURL: site, supportURL: site + "/about", privacyPolicyURL: site + "/privacy#ai-assistants",
      termsOfServiceURL: site + "/terms", logo: "./icon-512.png", composerIcon: "./icon-512.png",
      defaultPrompt: positive.slice(0, 3).map(test => test.prompt),
    },
    review: { test_cases: { positive, negative }, commerce: false },
    publication: { release_notes: "First release with UK pub search, drink comparisons and budget crawls." },
  } },
};
const mcp = {
  $schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
  mcpServers: { pubmaxx: {
    type: "streamable-http", url: site + "/api/mcp",
    extensions: { "com.openai": { auth: { type: "none" } } },
  } },
};

const output = resolve(process.argv[2] ?? "artifacts/pubmaxx.zip");
const dir = mkdtempSync(resolve(tmpdir(), "pubmaxx-plugin-"));
try {
  mkdirSync(dirname(output), { recursive: true });
  for (const [name, data] of Object.entries({ plugin, mcp })) {
    writeFileSync(resolve(dir, name + ".json"), JSON.stringify(data, null, 2) + "\n");
  }
  copyFileSync(new URL("../public/brand/icon-512.png", import.meta.url), resolve(dir, "icon-512.png"));
  const zip = execFileSync("zip", ["-qX", "-", "plugin.json", "mcp.json", "icon-512.png"], { cwd: dir });
  writeFileSync(output, zip);
  console.log(output);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
