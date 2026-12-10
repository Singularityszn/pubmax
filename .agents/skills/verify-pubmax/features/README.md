# PubMaxxing verification map

This folder holds the recipes for the user-facing features. Read this index, then use the matching feature file. Keep the four H2 sections in each file: `Sub-features`, `How to get to it (user POV)`, `Driving it with Playwright` and `Gotchas`.

## Baseline preconditions

- A production build from this checkout is served on your private port, and the doctor in `../SKILL.md` passes.
- The server runs with no secrets unless the change needs them. A signed-in preview writes production data, so never sign in to a preview for proof.
- Theme comes from `localStorage` key `pubmax-theme` (`light` or `dark`), set before the page loads.

## Proof and skip reporting

- Shoot each changed state at 390, 768 and 1440, light and night, and once with 150% text.
- Record the route, theme, width and action with every image.
- Report a path you could not reach, with the reason. Do not report it as proven through another path.

## Features

- [Home Pour](./home-pour.md): the desktop landing that picks a drink and a budget.
- [Map](./map.md): the 3-D map and its first priced pin.
- [Venue page](./venue-page.md): one pub's page with its price.
