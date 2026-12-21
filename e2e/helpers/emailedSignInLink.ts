import { expect, type Page } from "@playwright/test";

/**
 * The sign-in link local Supabase Auth emailed to this address, read from the
 * disposable project's mail catcher (Mailpit).
 */
export async function emailedSignInLink(page: Page, address: string): Promise<string> {
  const mail = process.env.PW_DISPOSABLE_MAIL_URL;
  expect(mail, "the disposable runner names its mail catcher").toBeTruthy();
  let link = "";
  await expect(async () => {
    const search = await page.request.get(`${mail}/api/v1/search`, { params: { query: `to:"${address}"` } });
    expect(search.ok()).toBe(true);
    const { messages } = (await search.json()) as { messages: Array<{ ID: string }> };
    expect(messages, "one email reached the new address").toHaveLength(1);
    const message = await page.request.get(`${mail}/api/v1/message/${messages[0]!.ID}`);
    const { HTML, Text } = (await message.json()) as { HTML: string; Text: string };
    const body = `${Text}\n${HTML}`.replaceAll("&amp;", "&");
    link = /https?:\/\/[^\s"'<>]+\/auth\/v1\/verify\?[^\s"'<>]+/.exec(body)?.[0] ?? "";
    expect(link, "the email carries a verify link").not.toBe("");
  }).toPass({ timeout: 30_000 });
  return link;
}
