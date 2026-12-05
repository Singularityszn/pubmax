import { expect, test } from "@playwright/test";

test("feedback ignores query strings and fragments", async ({ page }) => {
  await page.goto("/feedback?from=%2Fmessages%2Fprivate-example&handle=private-example&lat=51.5#private-example");
  const target = new URL((await page.getByRole("link", { name: "Open email draft", exact: true }).getAttribute("href"))!);
  expect([...target.searchParams]).toEqual([["subject", "PUBMAXX feedback"]]);
  expect(target.hash).toBe("");
  await expect(page.getByRole("main")).not.toContainText("private-example");
});

