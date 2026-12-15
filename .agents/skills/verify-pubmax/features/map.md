# Map

The map shows pubs as priced pins on a 3-D London. Time to the first priced pin on a phone is the product's speed metric.

## Sub-features

- `map-load` paints the map and releases the loading frame.
- `map-pin` paints a priced pin that opens the venue sheet.
- `map-shell` shows the phone controls: search, area, filters, more, near me and drink.
- `map-price` checks a selected pub while its Pint Drops load, after they arrive and after a failed read.

## How to get to it (user POV)

- Open `/map`, or choose "Open the map" on the home page.
- For `map-price`, run `npm run proof:map-price` in a checkout without local env files. It starts its own keyless build.
  It reopens the shared pub from `e2e/helpers/communitySheetFixture.ts` through search and simulates a 503 at `/map?sel=venue-1k89h7u`.
  The command prints the three phone screenshots and two trace paths under `artifacts/map-price/`.

## Driving it with Playwright

Preconditions: the doctor passes.

- **Loaded.** Wait for `.mapStage:has(.maplibreMap canvas):not(:has(.mapLoading))`. `expectMapLoadingFrameReleased` in `e2e/helpers/mobileMapShell.ts` does this.
- **Phone shell.** `expectMobileMapShellReady` and `mobileMapShellControl` in the same helper find each control.
- **Pins.** Pins paint on the canvas, so never guess where one is. Read the painted tap points with `page.evaluate(() => window.__pubmaxPaintedMapTapPoints?.())`. `components/map/canvas/paintedPinProbe.ts` publishes it in production builds too. Each point gives `kind`, `priceGbp`, `x` and `y`. Tap a point with `kind: "pin"`.
- **Proof.** Shoot the map after the loading frame releases, and tap one painted pin to show the venue sheet.

## Gotchas

- The basemap credit and tiles change between runs. Use `installDeterministicMapBasemap` from `e2e/helpers/mapNetworkFixtures.ts` when a shot compares map pixels.
- Speed claims need `perf/AGENTS.md`, not a screenshot.
