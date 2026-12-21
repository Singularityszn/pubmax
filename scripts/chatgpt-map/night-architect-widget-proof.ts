import { test } from "node:test";
import { expect } from "@playwright/test";
import { chromium } from "playwright";
import { nightArchitectWidget } from "@/lib/chatgpt/widget.server";

// A controlled MCP Apps host. It answers the handshake, records every view message and
// enforces a CSP with no remote origins, as a strict host would.
const host = `<!doctype html><meta charset="utf-8"><style>body{margin:0}iframe{display:block;width:100%;border:0}</style><iframe title="Night Architect" src="/widget"></iframe><script>
const frame=document.querySelector('iframe');
window.received=[];
const send=m=>frame.contentWindow.postMessage({jsonrpc:'2.0',...m},location.origin);
window.sendResult=result=>send({method:'ui/notifications/tool-result',params:result});
window.sendRequest=(id,method,params)=>send({id,method,params});
window.sendTheme=theme=>send({method:'ui/notifications/host-context-changed',params:{theme}});
addEventListener('message',event=>{
  if(event.source!==frame.contentWindow||event.data?.jsonrpc!=='2.0')return;
  const m=event.data;window.received.push(m);
  if(m.method==='ui/notifications/size-changed')frame.style.height=m.params.height+'px';
  if(m.method==='ui/initialize')send({id:m.id,result:{protocolVersion:'2026-01-26',hostInfo:{name:'controlled-test-host',version:'1'},hostCapabilities:{openLinks:{}},hostContext:{theme:'dark',displayMode:'inline'}}});
  if(m.method==='ui/open-link'||m.method==='ui/message')send({id:m.id,result:{}});
});</script>`;

function evening(name: string) {
  return { structuredContent: {
    area: "Camden", venueIds: ["venue-one", "venue-two", "venue-three"],
    budget: { knownPence: 2000 }, walking: { minutes: 12, basis: "straight-line" }, warnings: ["Check opening hours."],
    venues: [
      { id: "venue-one", name, latitude: 51.54, longitude: -0.14, href: "https://pubmaxxing.com/pubs/venue-one", history: [],
        prices: [
          { drink: "Model pint", priceGbp: 6.73, status: "estimate", observedAt: null, computedAt: "2026-10-05T23:53:08.357Z", basis: "regional model" },
          { drink: "Listed pint", priceGbp: 6.5, status: "recorded", observedAt: "2026-10-18T21:37:55.150Z" },
        ] },
      { id: "venue-two", name: "Second", latitude: 51.545, longitude: -0.145, href: "https://evil.example/pubs/venue-two", prices: [] },
      { id: "venue-three", name: "Third", latitude: 51.55, longitude: -0.13, prices: [] },
    ],
  } };
}

for (const width of [390, 1440]) test(`readable widget renders and talks to its host at width ${width}`, async () => {
  const widget = await nightArchitectWidget();
  expect(Buffer.byteLength(widget)).toBeLessThan(100 * 1024);
  const browser = await chromium.launch({ channel: process.env.PUBMAX_BROWSER_CHANNEL || undefined, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors: string[] = [];
    const remote: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => { if (!request.url().startsWith("http://pubmaxx.test/")) remote.push(request.url()); });
    await page.route("http://pubmaxx.test/**", (route) => route.fulfill({
      contentType: "text/html; charset=utf-8",
      headers: route.request().url().endsWith("/widget") ? { "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'" } : {},
      body: route.request().url().endsWith("/widget") ? widget : host,
    }));
    await page.goto("http://pubmaxx.test/");
    const received = () => page.evaluate(() => (window as unknown as { received: Array<{ method?: string; id?: number; params?: unknown; result?: unknown }> }).received);
    await expect.poll(async () => (await received()).map((m) => m.method)).toContain("ui/notifications/initialized");
    const frame = page.frames().find((entry) => entry.url().endsWith("/widget"))!;
    expect(await frame.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");

    await page.evaluate((result) => (window as unknown as { sendResult(r: unknown): void }).sendResult(result), evening("First stop"));
    await frame.getByRole("heading", { name: "1. First stop", exact: true }).waitFor();
    expect(await frame.locator("#venues time").allTextContents()).toEqual(["Modelled 6 October 2026", "Read 18 October 2026"]);
    expect(await frame.locator("#evening").textContent()).toContain("£20.00 per person");
    expect(await frame.locator("#sketch circle").count()).toBe(3);
    expect(await frame.locator("#sketch polyline").count()).toBe(1);
    expect(await frame.locator("#venues a").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href"))))
      .toEqual(["https://pubmaxxing.com/pubs/venue-one"]);

    await expect.poll(() => page.locator("iframe").evaluate((node) => node.getBoundingClientRect().height)).toBeGreaterThan(600);
    await page.screenshot({ path: `artifacts/chatgpt-map/night-widget-${width}-dark.png`, fullPage: true });

    const frameHeight = () => page.locator("iframe").evaluate((node) => node.getBoundingClientRect().height);
    const closed = await frameHeight();
    await frame.getByText("What needs checking").click();
    await expect.poll(frameHeight).toBeGreaterThan(closed);
    await frame.getByText("What needs checking").click();
    await expect.poll(frameHeight).toBe(closed);

    await frame.getByRole("link", { name: "Open pub in PUBMAXX" }).click();
    await expect.poll(async () => (await received()).find((m) => m.method === "ui/open-link")?.params)
      .toEqual({ url: "https://pubmaxxing.com/pubs/venue-one" });
    await frame.getByRole("button", { name: "Find another pub for stop 2" }).click();
    await frame.getByText("Alternative requested in the conversation.").waitFor();

    const picker = { areaPicker: { url: "https://pubmaxxing.com/near" }, venues: [] };
    await page.evaluate((data) => (window as unknown as { sendResult(r: unknown): void }).sendResult({ structuredContent: data }), picker);
    const areaLink = frame.getByRole("link", { name: "Choose an area on PUBMAXX" });
    await areaLink.waitFor();
    expect(await frame.locator("#venues li, #sketch circle").count()).toBe(0);
    expect(await frame.locator("#evening").isVisible()).toBe(false);
    const colors = await areaLink.evaluate((node) => {
      const { color, backgroundColor } = getComputedStyle(node);
      return { color, backgroundColor };
    });
    expect(colors.color).not.toBe(colors.backgroundColor);
    await areaLink.click();
    await expect.poll(async () => (await received()).filter((m) => m.method === "ui/open-link").at(-1)?.params)
      .toEqual({ url: picker.areaPicker.url });

    await page.evaluate((result) => (window as unknown as { sendResult(r: unknown): void }).sendResult(result), evening("First stop"));
    await frame.getByRole("heading", { name: "1. First stop", exact: true }).waitFor();
    expect(await frame.locator("footer a").getAttribute("href")).toBe("https://pubmaxxing.com/map");
    await page.evaluate(() => (window as unknown as { sendTheme(t: string): void }).sendTheme("light"));
    await expect.poll(() => frame.evaluate(() => document.documentElement.dataset.theme)).toBe("light");
    await page.screenshot({ path: `artifacts/chatgpt-map/night-widget-${width}-light.png`, fullPage: true });
    const show = (structuredContent: unknown) => page.evaluate((data) =>
      (window as unknown as { sendResult(r: unknown): void }).sendResult({ structuredContent: data }), structuredContent);
    const walk = evening("No drink prices").structuredContent;
    await show({ ...walk, venues: walk.venues.map(pub => ({ ...pub, prices: [] })), budget: { knownPence: 0, missingPrices: 3 } });
    await frame.getByRole("heading", { name: "1. No drink prices" }).waitFor();
    expect(await frame.locator("#evening").textContent()).not.toContain("£0.00");
    const prices = ["Soda water", "Tea", "Apple juice", "Flat white"].map(drink => ({ drink, priceGbp: 3 }));
    await show({ area: "Camden", venues: [{ ...walk.venues[0], name: "Menu", prices }] });
    await frame.getByRole("heading", { name: "Menu", exact: true }).waitFor();
    const search = frame.getByRole("searchbox", { name: "Search drinks" });
    await search.fill("flat white");
    expect(await frame.locator(".price").allTextContents()).toEqual(["£3.00 · Flat white"]);
    await search.fill("");
    await frame.getByRole("button", { name: "Show 1 more" }).click();
    expect(await frame.locator(".price").count()).toBe(4);
    await page.evaluate(() => (window as unknown as { sendRequest(id: number, m: string): void }).sendRequest(901, "ping"));
    await expect.poll(async () => (await received()).find((m) => m.id === 901 && !m.method)?.result).toEqual({});
    await expect.poll(async () => (await received()).some((m) => m.method === "ui/notifications/size-changed")).toBe(true);

    await page.evaluate(() => (window as unknown as { sendRequest(id: number, m: string): void }).sendRequest(902, "ui/resource-teardown"));
    await expect.poll(async () => (await received()).find((m) => m.id === 902 && !m.method)?.result).toEqual({});
    await page.evaluate((result) => (window as unknown as { sendResult(r: unknown): void }).sendResult(result), evening("After teardown"));
    // Messages arrive in order, so a ping reply proves the result was handled.
    await page.evaluate(() => (window as unknown as { sendRequest(id: number, m: string): void }).sendRequest(903, "ping"));
    await expect.poll(async () => (await received()).some((m) => m.id === 903 && !m.method)).toBe(true);
    expect(await frame.getByRole("heading", { name: "1. After teardown" }).count()).toBe(0);

    expect(remote).toEqual([]);
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
});
