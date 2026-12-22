// Relative-import safe: lib/harvest/chainDeals.ts reaches this from plain-node CLIs.

/** Lowercase, collapse whitespace runs to one space, and trim. */
export function normalizeSearchText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/** A typed search without the "?", "!" or "." a phone or a question leaves at its end. */
export function trimTypedSearch(value: string): string {
  let end = value.length;
  while (end > 0 && /[\s?!.]/.test(value.charAt(end - 1))) end -= 1;
  return value.slice(0, end).trimStart();
}

/** Lowercase kebab slug: every non-alphanumeric run becomes one hyphen, none at the ends. */
export function kebabSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
