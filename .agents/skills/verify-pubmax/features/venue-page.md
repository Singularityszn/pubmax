# Venue page

Each pub has a page at `/pubs/<venue-id>` with its name, area and price. A pub with no recorded price shows its borough or zone estimate.

## Sub-features

- `venue-head` shows the pub name and area.
- `venue-price` shows the price, or the estimate when no price is recorded.

## How to get to it (user POV)

- Tap a pin on the map and open the pub.
- Open a shared link to `/pubs/<venue-id>`.

## Driving it with Playwright

Preconditions: the doctor passes, and you know one venue id. `venue-qall4d` is the id the proof command documents.

- **Open.** `page.goto("/pubs/venue-qall4d")`, then wait for `page.getByRole("heading", { level: 1 })`.
- **Proof.** `npm run proof:design -- --page pub=/pubs/venue-qall4d ...` shoots it at both widths and themes.

## Gotchas

- Never invent a price for a fixture. Use a venue whose price is in the shipped data.
- A venue id can leave the data when the packs rebuild. If the page answers 404, pick another id from the map.
