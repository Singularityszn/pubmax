import { expect, type Page } from "@playwright/test";

/** The welcome screen's heading. */
export const FIRST_RUN_TITLE = "Fancy a pint?";

/** Pick Soho from the area sheet, then set a £6 budget from the answer. */
export async function answerFromSoho(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Choose an area" }).click();
  await page.getByRole("button", { name: /^Soho/ }).click();
  await setFirstRunBudget(page, "£6 or less");
}

/** The budget is a choice the answer offers, and it comes straight back. */
export async function setFirstRunBudget(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: "Set a budget" }).click({ timeout: 45_000 });
  await page.getByRole("button", { name: label }).click();
  await page.getByRole("button", { name: "Continue" }).click();
}

/** Walk the first-run journey to the Pub Pal step, from an area and not a location prompt. */
export async function answerFirstRunQuestions(page: Page): Promise<void> {
  await answerFromSoho(page);
  await expect(page.getByRole("button", { name: "Keep this pub" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Choose a Pub Pal" }).click();
  await expect(page.getByRole("heading", { name: "Pick your Pub Pal." })).toBeVisible();
}
