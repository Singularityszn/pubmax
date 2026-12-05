export function typeRelativePriceBands(rows) {
  const bands = new Map();
  for (const kind of ["bar", "food", "restaurant"]) {
    const ranked = rows
      .filter((row) => row.kind === kind)
      .slice()
      .sort(
        (a, b) => a.anchor.price - b.anchor.price || a.id.localeCompare(b.id),
      );
    const lowCutoff = ranked[Math.ceil(ranked.length / 3) - 1]?.anchor.price;
    const midCutoff =
      ranked[Math.ceil((ranked.length * 2) / 3) - 1]?.anchor.price;
    for (const row of ranked) {
      bands.set(
        row.id,
        row.anchor.price <= lowCutoff
          ? 0
          : row.anchor.price <= midCutoff
            ? 1
            : 2,
      );
    }
  }
  return bands;
}
