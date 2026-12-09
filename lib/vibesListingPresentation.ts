const DATE_PARTS = { timeZone: "Europe/London", day: "numeric" } as const;
const LONG_DATE = new Intl.DateTimeFormat("en-GB", { ...DATE_PARTS, weekday: "long", month: "long" });
const SHORT_DATE = new Intl.DateTimeFormat("en-GB", { ...DATE_PARTS, weekday: "short", month: "short" });

export function vibesListingDisplayTitle(title: string, occurrence: string | undefined): string {
  if (!occurrence) return title;
  const date = new Date(occurrence.length === 10 ? `${occurrence}T12:00:00Z` : occurrence);
  if (!Number.isFinite(date.getTime())) return title;
  const long = LONG_DATE.formatToParts(date);
  const short = SHORT_DATE.formatToParts(date);
  const part = (parts: Intl.DateTimeFormatPart[], type: string) => parts.find((value) => value.type === type)?.value;
  const weekday = `(?:${part(long, "weekday")}|${part(short, "weekday")})\\.?`;
  const dayMonth = `${part(long, "day")}(?:st|nd|rd|th)?\\s+(?:${part(long, "month")}|${part(short, "month")})\\.?`;
  const prefix = new RegExp(`^\\s*(?:${weekday}(?:,?\\s+${dayMonth})?|${dayMonth})\\s*[:\\-\\u2013\\u2014]\\s*(?=\\S)`, "i");
  return title.replace(prefix, "");
}

export function listingPubInitial(name: string): string {
  return name.trim().replace(/^the\s+/i, "").charAt(0).toLocaleUpperCase("en-GB");
}
