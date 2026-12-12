type DistanceFormat = {
  roundToMetres: number;
  metres: (metres: number) => string;
  kilometres: (kilometres: number) => string;
};

/** Round a distance before choosing metres or kilometres for its label. */
export function formatDistance(metres: number, format: DistanceFormat): string {
  const roundedMetres = Math.round(metres / format.roundToMetres) * format.roundToMetres;
  return roundedMetres < 1000
    ? format.metres(roundedMetres)
    : format.kilometres(metres / 1000);
}
