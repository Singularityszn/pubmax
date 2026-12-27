/** How many pubs one comparison holds. */
export const PUB_COMPARISON_MAX_VENUES = 3;

/** The pub ids of a comparison, as a link or a request carries them. Null when any id is malformed or repeated. */
export function parseComparisonVenueIds(value: unknown, allowEmpty = false): string[] | null {
  if (!Array.isArray(value) || value.length > PUB_COMPARISON_MAX_VENUES || (!allowEmpty && value.length === 0)) return null;
  const ids: string[] = [];
  for (const id of value) {
    if (typeof id !== "string" || !/^[A-Za-z0-9:_-]{1,128}$/.test(id) || ids.includes(id)) return null;
    ids.push(id);
  }
  return ids;
}
