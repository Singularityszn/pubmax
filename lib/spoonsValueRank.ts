/**
 * The rank order our own arithmetic produces: most units first, ties sharing a
 * rank. The importer asks it for the edition, and the reader asks it again
 * once a closed pub has left the ranking.
 *
 * THE TIE IS ON UNITS ALONE, and that is the whole rule rather than a
 * convention borrowed from the source. The question the ranking asks is what
 * £10 buys, so two pubs that hand over the same units both answer it equally,
 * and one having 3p left over is not a better answer. Cost orders a tie for
 * display and never splits it.
 */
export function rankByUnits(
  rows: readonly { id: string; milliunits: number; pence: number }[],
): Map<string, number> {
  const ordered = [...rows].sort((a, b) => b.milliunits - a.milliunits);
  const out = new Map<string, number>();
  let rank = 0;
  let seen = 0;
  let previous: number | null = null;
  for (const row of ordered) {
    seen += 1;
    if (row.milliunits !== previous) {
      rank = seen;
      previous = row.milliunits;
    }
    out.set(row.id, rank);
  }
  return out;
}
