export const OPEN_CRAWL_TAGS = [
  "lively", "quiet", "sports", "quiz", "music", "alcohol-free-friendly", "coffee-start", "bender",
] as const;
export type OpenCrawlTag = (typeof OPEN_CRAWL_TAGS)[number];
export const OPEN_CRAWL_TAG_LIMIT = 3;
export const OPEN_CRAWL_TAG_LABELS: Record<OpenCrawlTag, string> = {
  lively: "Lively", quiet: "Quiet", sports: "Sports", quiz: "Quiz", music: "Music",
  "alcohol-free-friendly": "Alcohol-free friendly", "coffee-start": "Coffee start", bender: "Bender",
};
export const OPEN_CRAWL_TAG_PICTURES: Record<OpenCrawlTag, string> = {
  lively: "🎉", quiet: "🌿", sports: "⚽", quiz: "📝", music: "🎶",
  "alcohol-free-friendly": "🥤", "coffee-start": "☕", bender: "🍻",
};

export function parseOpenCrawlTags(value: unknown): OpenCrawlTag[] | null {
  if (!Array.isArray(value) || value.length > OPEN_CRAWL_TAG_LIMIT || new Set(value).size !== value.length) return null;
  return value.every((tag): tag is OpenCrawlTag => typeof tag === "string" &&
    (OPEN_CRAWL_TAGS as readonly string[]).includes(tag)) ? [...value] : null;
}
export function matchesOpenCrawlTag(row: { tags?: readonly OpenCrawlTag[] }, tag: OpenCrawlTag | null): boolean {
  return tag === null || (row.tags ?? []).includes(tag);
}
