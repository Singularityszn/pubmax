export function normaliseFixtureTitle(title: string): string {
  return title.toLowerCase().replace(/\b(?:fc|afc)\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

/** The two teams alone, from a title such as "Arsenal FC v Chelsea FC - Premier League". */
export function fixturePair(title: string): string {
  return normaliseFixtureTitle(title.split(" - ")[0] ?? "");
}
