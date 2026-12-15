import { strict as assert } from "node:assert";

const nearby = {
  page: "Find my drink nearby",
  destination: "/near?mode=pint",
  route: "/near?patch=soho",
};

const group = {
  page: "Get the group out",
  destination: "/plan#compare-pubs",
  route: "/plan#compare-pubs",
};

async function localOptions(page) {
  await page.locator(".nmnCard").first().waitFor();
  await page.getByText(/priced pubs around Soho/).first().waitFor();
}

async function chosenDrink(page) {
  const drinks = page.getByTestId("near-cheapest-anything");
  await drinks.getByRole("button", { name: "Alcohol-free", exact: true }).click();
  const row = drinks.locator(".nmnAnythingRow").filter({ hasText: /Lucky Saint/i }).first();
  await row.waitFor();
  assert.match(await row.innerText(), /£\d+\.\d\d\s*·\s*pint/i);
  await frame(page.locator(".nmnCard").last(), 4);
  assert(await row.evaluate((el) => {
    const { top, bottom } = el.getBoundingClientRect();
    return top >= 0 && bottom <= innerHeight;
  }), "The selected drink is outside the frame");
}

async function compareOrders(page) {
  const search = page.locator("#comparison-pub-search");
  for (const name of ["The Cambridge", "The Argyll Arms"]) {
    await search.fill(name);
    await page.getByRole("button", { name: `Add ${name}, Westminster`, exact: true }).click();
  }
  const menu = page.locator("#comparison-drink");
  for (const label of [/Neck Oil, pint$/i, /Lucky Saint, pint$/i]) {
    const value = await menu.locator("option").filter({ hasText: label }).getAttribute("value");
    assert(value, "The named serving is no longer listed");
    await menu.selectOption({ value });
    await page.getByRole("button", { name: "Add to order" }).click();
  }
  await page.getByRole("button", { name: "Compare these pubs" }).click();
  const results = page.locator(".pubComparisonResults");
  await results.getByRole("heading", { name: "Lowest complete total" }).waitFor();
  const answers = results.locator(".pubComparisonResult");
  assert.equal(await answers.count(), 2);
  for (const answer of await answers.all()) {
    const text = await answer.innerText();
    assert.match(text, /Order total £\d+\.\d\d/);
    assert.match(text, /Neck Oil, pint: £/i);
    assert.match(text, /Lucky Saint, pint: £/i);
  }
  await frame(results);
}

async function invitation(page) {
  await compareOrders(page);
  const share = page.locator(".pubComparisonShare");
  await share.getByRole("button", { name: "Share pub links" }).waitFor();
  const draft = share.getByRole("textbox", { name: "Pub links to share" });
  const text = await draft.inputValue();
  const fits = await draft.evaluate((el) =>
    el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1);
  assert(fits, "The invitation is clipped");
  for (const name of ["The Cambridge", "The Argyll Arms"]) assert(text.includes(name));
  assert.doesNotMatch(text, /localhost|127\.0\.0\.1|£|Neck Oil|Lucky Saint/i);
  await frame(share);
}

async function frame(section, inset = 16) {
  await section.evaluate((node, offset) => {
    node.scrollIntoView({ block: "start", behavior: "instant" });
    window.scrollBy({ top: -offset, behavior: "instant" });
  }, inset);
}

export const CAMPAIGN_SHOTS = [
  { ...nearby, slug: "nearby", caption: "Start with a neighbourhood you know.", prepare: localOptions },
  { ...nearby, slug: "my-drink", caption: "See the drink, the size and the price.", prepare: chosenDrink },
  { ...group, slug: "order", caption: "Compare the same order at two pubs.", prepare: compareOrders },
  { ...group, slug: "group", caption: "Give your mates two places to choose from.", prepare: invitation },
];
