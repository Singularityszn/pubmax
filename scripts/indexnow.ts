import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";

const origin = "https://pubmaxxing.com";
const endpoint = "https://api.indexnow.org/indexnow";
const key = "1cda7c088acd4a15a1da076ea463e46c";

function page(raw: string) {
  if (raw === origin) return origin + "/";
  const url = new URL(raw);
  if (url.origin !== origin || url.username || url.password || url.hash ||
    (url.search && url.href !== origin + "/social?tab=discover") ||
    url.href !== raw || /^(?:\/api|\/_next)(?:\/|$)/i.test(url.pathname)) {
    throw new Error("Supply canonical public HTTPS page URLs on pubmaxxing.com without private parameters or fragments.");
  }
  return url.href;
}

function validDay(value: string | undefined): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

async function sitemap(since?: string) {
  const response = await fetch(origin + "/sitemap.xml", { redirect: "error", signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Sitemap returned HTTP ${response.status}`);
  const { document } = new JSDOM(await response.text(), { contentType: "application/xml" }).window;
  if (document.documentElement.localName !== "urlset") throw new Error("Expected a URL sitemap.");
  const locations = [...document.querySelectorAll("url > loc")];
  if (!locations.length) throw new Error("The sitemap has no pages.");
  return locations.filter(node => {
    if (!since) return true;
    const modified = node.parentElement?.querySelector("lastmod")?.textContent.trim();
    if (!modified) return false;
    const day = modified.slice(0, 10);
    if (!validDay(day) || (modified !== day && (!modified.startsWith("T", 10) || !Number.isFinite(Date.parse(modified))))) {
      throw new Error("Invalid sitemap lastmod. No URLs sent.");
    }
    return Date.parse(modified) >= Date.parse(since);
  }).map(node => node.textContent.trim());
}

export async function submitIndexNow(args: string[]) {
  const send = args.includes("--send");
  const urls = args.filter(arg => arg !== "--send");
  const byDate = urls.includes("--since");
  if (byDate && (urls.length !== 3 || urls[0] !== "--sitemap" || urls[1] !== "--since" || !validDay(urls[2]))) {
    throw new Error("Use --sitemap --since YYYY-MM-DD with a valid UTC date.");
  }
  const list = urls[0] === "--sitemap" && (byDate || urls.length === 1)
    ? await sitemap(byDate ? urls[2] : undefined) : urls;
  if (byDate && !list.length) return { pages: 0, submitted: 0 };
  if (!list.length) throw new Error("Supply changed URLs or --sitemap.");
  const pages = [...new Set(list.map(page))];
  const file = await readFile(new URL(`../public/${key}.txt`, import.meta.url), "utf8");
  if (file.trim() !== key) throw new Error("IndexNow key file mismatch.");
  if (!send) return { pages: pages.length, submitted: 0 };
  for (let start = 0; start < pages.length; start += 10000) {
    const response = await fetch(endpoint, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host: new URL(origin).hostname, key, keyLocation: `${origin}/${key}.txt`, urlList: pages.slice(start, start + 10000) }),
    });
    await response.body?.cancel();
    if (![200, 202].includes(response.status)) {
      throw new Error(`IndexNow returned HTTP ${response.status} after ${start} URLs.`);
    }
    console.log(`IndexNow HTTP ${response.status} for batch ${start / 10000 + 1}.`);
  }
  return { pages: pages.length, submitted: pages.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  submitIndexNow(process.argv.slice(2)).then(console.log).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
