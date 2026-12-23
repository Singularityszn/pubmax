import { expect, type Page } from "@playwright/test";

/**
 * The pub's own page lists this drink at this price, in one item. An amount
 * alone proves nothing: a wine or a pub nearby can cost the same. The
 * alcohol-free version is another drink. Read from the HTML the server sends.
 */
export async function expectPubPageListsDrink(page: Page, pubPath: string, drink: string, priceLabel: string): Promise<void> {
  const response = await page.request.get(pubPath);
  expect(response.status()).toBe(200);
  const items = await page.evaluate(
    (html) => Array.from(new DOMParser().parseFromString(html, "text/html").querySelectorAll("li"), (item) => item.textContent?.replace(/\s+/g, " ").trim() ?? ""),
    await response.text(),
  );
  const matches = items.filter((item) => {
    const [name = ""] = item.split("£");
    return item.endsWith(priceLabel) && name.toLowerCase().startsWith(drink.toLowerCase()) && !/0[.,]0|alcohol.free/i.test(name);
  });
  expect(matches, `${pubPath} lists ${drink} at ${priceLabel}`).not.toEqual([]);
}
