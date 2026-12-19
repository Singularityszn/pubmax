import { setTimeout as sleep } from "node:timers/promises";

import { MAX_PDF_BYTES, readPdfText } from "@/lib/harvest/pdfText";
import { createRobotsChecker, looksLikeChallengePage } from "@/lib/harvest/robots";
import { isHarvestableChainMenuUrl, isHarvestableOperatorUrl } from "@/lib/harvest/sourcePolicy";
import { htmlLinks } from "@/lib/harvest/ukFoodCrawl";
import { pageText } from "@/lib/harvest/ukPriceCrawl";
import {
  BoundedHarvestResourceError,
  fetchBoundedHarvestResource,
} from "../../lib/boundedHarvestResource.mjs";
import type { Target } from "./londonCoverageRoster";

const MIN_DELAY_MS = 1_500;
const MAX_DELAY_MS = 60_000;
const CONTENT_TYPES = ["text/html", "application/xhtml+xml", "application/pdf", "text/plain"];

class CoverageRefusal extends Error {}

type MenuReferral = { finalUrl: string; body: string };

// 24 Social serves multiple operators. Require the exact menu link from this
// Stonegate branch and bind the read to that PDF, including the final URL.
export function linkedStonegatePdf(url: string, branchHost: string, page: MenuReferral): boolean {
  if (!isHarvestableChainMenuUrl(page.finalUrl, "stonegate-menu-prices")) return false;
  if (new URL(page.finalUrl).hostname.replace(/^www\./, "") !== branchHost) return false;
  if (!/^https:\/\/24-social\.com\/stonegate\/[A-Za-z0-9]+\/domains\/\d+\/menus\/\d+\/[\w-][\w.-]*\.pdf$/i.test(url)) return false;
  return htmlLinks(page.body).includes(url);
}

export function coverageFetcher(sourceId?: "stonegate-menu-prices") {
  const permitted = (url: string) => sourceId
    ? isHarvestableChainMenuUrl(url, sourceId)
    : isHarvestableOperatorUrl(url);
  const minimum = sourceId ? 1_600 : MIN_DELAY_MS;
  const delays = new Map<string, number>();
  const nextRequest = new Map<string, number>();
  const stopped = new Set<string>();
  const requestHost = (input: RequestInfo | URL) =>
    new URL(input instanceof Request ? input.url : input).hostname.replace(/^www\./, "");
  const reserve = (host: string) => {
    const spacing = delays.get(host) ?? minimum;
    if (stopped.has(host) || spacing > MAX_DELAY_MS) throw new CoverageRefusal("Host declined or exceeded the pilot's request interval.");
    const now = Date.now();
    const start = Math.max(now, nextRequest.get(host) ?? 0);
    if (start - now > MAX_DELAY_MS) throw new CoverageRefusal("Host request queue exceeds the maximum request interval.");
    nextRequest.set(host, start + spacing);
    return start - now;
  };
  const checkedFetch: typeof fetch = async (input, init) => {
    const host = requestHost(input);
    if (stopped.has(host)) throw new CoverageRefusal("The host declined an earlier request.");
    const response = await fetch(input, init);
    if ([401, 403, 429].includes(response.status) || response.headers.has("retry-after")) stopped.add(host);
    return response;
  };
  const checkRobots = createRobotsChecker({
    fetchImpl: async (input, init) => {
      const host = requestHost(input);
      const delay = reserve(host);
      if (delay) await sleep(delay);
      return checkedFetch(input, init);
    },
  });
  const robotsChecker: typeof checkRobots = async (url) => {
    const decision = await checkRobots(url);
    const host = new URL(url).hostname.replace(/^www\./, "");
    if (decision.crawlDelayMs && decision.crawlDelayMs > (delays.get(host) ?? minimum)) {
      const spacing = decision.crawlDelayMs;
      delays.set(host, spacing);
      nextRequest.set(host, Math.max(nextRequest.get(host) ?? 0, Date.now() + spacing));
    }
    return decision;
  };
  const read = async (url: string, target: Target, referral?: MenuReferral) => {
    const asset = sourceId && referral && linkedStonegatePdf(url, target.host, referral);
    if (referral && !asset) throw new CoverageRefusal("The branch did not link this menu.");
    const host = asset ? "24-social.com" : target.host;
    const fetchDocument = (address: string) => fetchBoundedHarvestResource({
      url: address,
      isAllowedUrl: (candidate) => asset
        ? candidate === url
        : permitted(candidate) && new URL(candidate).hostname.replace(/^www\./, "") === target.host,
      robotsChecker,
      requestDelayMs: () => reserve(host),
      fetchImpl: checkedFetch,
      expectedContentTypes: asset ? ["application/pdf"] : CONTENT_TYPES,
      maxBytes: asset ? MAX_PDF_BYTES : 4 * 1024 * 1024,
      timeoutMs: 18_000,
    });
    const document = await fetchDocument(url).catch(async (error: unknown) => {
      if (asset || !(error instanceof BoundedHarvestResourceError) || error.code !== "redirect-refused") throw error;
      const redirect = /^cross-origin or unlisted redirect refused: (https?:\/\/\S+)$/.exec(error.message)?.[1];
      if (!redirect || !permitted(redirect)) throw error;
      const canonical = new URL(redirect);
      if (canonical.protocol !== "https:" || canonical.port || canonical.hostname.replace(/^www\./, "") !== target.host) throw error;
      // A bare domain and its www spelling can publish different robots rules.
      // The new HTTPS origin must pass its own check before it gets a request.
      // Wait for the shared host slot before starting the new robots timeout.
      const wait = (nextRequest.get(target.host) ?? 0) - Date.now();
      if (wait > 0) await sleep(wait);
      return fetchDocument(canonical.href);
    });
    const { bytes, finalUrl, contentType } = document;
    if (contentType === "application/pdf") {
      // PDF.js transfers its input. Keep the linked menu bytes for the receipt.
      const text = await readPdfText(asset ? Uint8Array.from(bytes) : bytes);
      return { body: text, finalUrl, format: "text" as const, ...(asset ? { bytes } : {}) };
    }
    const body = new TextDecoder().decode(bytes);
    if (looksLikeChallengePage(body)) {
      stopped.add(target.host);
      throw new CoverageRefusal("The host served an access challenge.");
    }
    return { body, finalUrl, format: contentType === "text/plain" ? "text" as const : "html" as const };
  };
  return read;
}

export function isMissingPage(error: unknown): boolean {
  return error instanceof BoundedHarvestResourceError && error.code === "http-refused" && /HTTP (404|410)$/.test(error.message);
}

export function termsRestrictCollection(body: string, format: "text" | "html"): boolean {
  const text = pageText(body, false, format).replace(/\s+/g, " ").trim();
  // An empty response or a script shell cannot establish the linked terms.
  if (!text) return true;
  const restricted = /\b(?:scrap(?:e|es|ing|ers?)|data mining|automated (?:access|means|collection|tools?|methods?)|robots?|spiders?)\b/i;
  const prohibited = /\b(?:must not|may not|shall not|not to|never|cannot|can not|prohibit(?:ed|s)?|not permitted|not allowed|not authori[sz]ed|do not|without (?:our )?(?:prior )?(?:(?:express|explicit) )?(?:written )?(?:permission|consent))\b/i;
  const commercialRestriction = /\b(?:non-commercial use only|for personal use only|not for commercial use)\b/i;
  const siteCopyingBan = /\ball copying(?: of (?:the )?(?:web)?site content)? is prohibited[.!?]?$/i;
  const personalCopies = /\bpersonal,? non-commercial use\b/i;
  const otherCopiesBanned = /\ball other copying is prohibited\b/i;
  return text.split(/(?<=[.!?])\s+/).some((sentence) =>
    commercialRestriction.test(sentence) ||
    siteCopyingBan.test(sentence) ||
    (personalCopies.test(sentence) && otherCopiesBanned.test(sentence)) ||
    (restricted.test(sentence) && prohibited.test(sentence)),
  );
}
