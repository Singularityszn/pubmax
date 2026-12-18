const BLACKFRIAR_SEARCH_NAMES = ["The Black Friar", "The Black Friar, Blackfriars"];
// The Croydon duplicate was merged into venue-44kfjo. Keep its former name
// searchable only while that id still carries the merged name.
const SPREADEAGLE_SEARCH_NAMES = ["The Spread Eagle, Croydon"];

// Every name a search may match a venue by. The reader-facing name drops an
// operator suffix (lib/venueDisplay.ts), so the dataset's own name rides along
// as `sourceName` and "wetherspoon" still finds "The George - JD Wetherspoon".
export function venueSearchNames(venue) {
  const names = venue.sourceName ? [venue.name, venue.sourceName] : [venue.name];
  if (venue.id === "venue-eltcmh") return [...names, ...BLACKFRIAR_SEARCH_NAMES];
  if (venue.id === "venue-44kfjo" && venue.name === "The Spreadeagle") return [...names, ...SPREADEAGLE_SEARCH_NAMES];
  return names;
}
