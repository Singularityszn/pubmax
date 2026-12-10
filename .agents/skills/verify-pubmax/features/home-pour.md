# Home Pour

At 768 px and wider, the home page shows the Pour. A person chooses a drink and a budget and sees how many pubs pour it at that price.

## Sub-features

- `pour-drink` selects one drink from the drink group.
- `pour-budget` changes the budget and updates the answer line.
- `pour-cta` opens the map or starts a Plan.

## How to get to it (user POV)

- Open `/` at 768 px or wider. Below 768 px, `/` shows the phone map instead.

## Driving it with Playwright

Preconditions: the doctor passes, and the theme is stored before load.

- **Drink.** `page.getByRole("group", { name: "Choose a drink" }).getByRole("button")` lists the drinks. The selected one has `aria-pressed="true"` and the class `isSelected`.
- **Budget.** Fill `page.getByLabel("Drink budget in pounds")`, then press `Tab`. The value commits on blur, and the `.dpBudgetAnswer` live region changes.
- **Primary action.** `page.getByRole("link", { name: /^Open the map/ })` (class `dpCtaPrimary`) is the primary. `page.getByRole("link", { name: "Plan a crawl" })` (class `dpCtaSecondary`) is the secondary.
- **Proof.** Shoot `/` at 768 and 1440 in both themes. Read `getComputedStyle` on `.dpDrinkTab.isSelected` and `.dpCtaPrimary` for colour changes.

## Gotchas

- The Pour does not exist below 768 px. A 390 shot of `/` shows the phone map.
- Night colours come from `:root[data-theme="dark"]` rules in `components/landing/desktopPourHero.css`.
