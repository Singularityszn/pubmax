export function normaliseFixtureTitle(title: string): string {
  return title.toLowerCase().replace(/\b(?:fc|afc)\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}
