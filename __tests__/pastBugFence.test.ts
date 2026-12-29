import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { ratchetErrors, suppressionErrors } from "@/lib/pastBugFence.mjs";

const eslint = new ESLint({ cwd: process.cwd() });

async function refused(rule: string, code: string, file: string) {
  const results = await eslint.lintText(code, { filePath: path.resolve(file) });
  const messages = results.flatMap((result) => result.messages);
  expect(messages.filter((message) => message.fatal)).toEqual([]);
  return messages.filter((message) => message.ruleId === `past-bug/${rule}`).length;
}

const PANEL = "components/social/Panel.tsx";

describe("constructs that broke the product before", () => {
  it.each([
    ['const [handle] = useState(() => localStorage.getItem("handle") ?? "");', 1],
    ['const [wide] = useState(typeof window === "undefined" ? false : window.innerWidth > 640);', 1],
    ['function readHandle() { return localStorage.getItem("handle") ?? ""; }\nconst [handle] = useState(readHandle);', 1],
    ['const read = () => sessionStorage.getItem("tab");\nconst [tab] = useState(() => read() ?? "map");', 1],
    ['const [handle, setHandle] = useState("");\nuseEffect(() => setHandle(localStorage.getItem("handle") ?? ""), []);', 0],
    ["const [open] = useState(() => props.window.open);", 0],
    ["function Row({ document }) { const [title] = useState(() => document.title); return title; }", 0],
    ["const Row = ({ document }) => { const [title] = useState(() => document.title); return title; };", 0],
    ["const [flag] = useState(() => (window as any).__FLAG__);", 1],
    ["const [actions] = useState(() => ({ open: () => window.open(url) }));", 0],
    ["const [later] = useState(() => { function read() { return localStorage.length; } return read; });", 0],
    ["const [rows] = useState(() => ids.map((id) => localStorage.getItem(id)));", 1],
    ["const [size] = useState(() => (() => window.innerWidth)());", 1],
    ["declare function read(): number;\nconst [value] = useState(read);", 0],
    ["const read = (id) => localStorage.getItem(id);\nconst [rows] = useState(() => ids.map(read));", 1],
    ["const make = () => () => window.open(url);\nconst [open] = useState(make);", 0],
    ["const [hash] = useState(() => location.hash);", 1],
    ['const [theme] = useState(() => globalThis.localStorage.getItem("theme"));', 1],
    ['const wide = typeof window !== "undefined" && window.innerWidth > 640;\nconst [w] = useState(wide);', 1],
    ["const [scroll] = useState(() => debounce(() => window.scrollTo(0, 0), 100));", 0],
    ["const [print] = useState(() => Object.freeze(() => window.print()));", 0],
    ["const [f] = useState(() => globalThis.fetch);", 0],
    [
      "function Panel({ getInitial }) { const [v] = useState(() => getInitial()); useEffect(() => { window.scrollTo(0, 0); }, []); return v; }",
      0,
    ],
  ])("a state initialiser may not read the browser: %s", async (code, count) => {
    expect(await refused("hydration-state", code, PANEL)).toBe(count);
  });

  it.each([
    ['const rows = await fetch("/api/crawls").then((r) => r.json()).catch(() => []);', PANEL, 1],
    ["async function load() { try { return await read(); } catch { return []; } }", PANEL, 1],
    ["async function load() { try { return await read(); } catch (error) { console.error(error); return []; } }", PANEL, 1],
    ["const rows = await read().catch(() => [] as Row[]);", PANEL, 1],
    ["const rows = await read().catch(() => { return []; });", PANEL, 1],
    ["async function load() { try { return await read(); } catch { return { status: 'failed' }; } }", PANEL, 0],
    ["function stored(text) { try { return JSON.parse(text); } catch { return []; } }", PANEL, 0],
    ["async function stored(text) { try { return JSON.parse(text); } catch { await log(); return []; } }", PANEL, 0],
    ["async function stored(text) { try { return JSON.parse(text); } catch { try { await log(); } catch {} return []; } }", PANEL, 0],
    ["async function load() { try { return await read(); } catch (e) { if (e instanceof Error) return []; throw e; } }", PANEL, 1],
    ["async function load() { try { return await read(); } catch { return rows.filter(() => { return []; }); } }", PANEL, 0],
    ["async function load() { try { return await read(); } catch { return []; } }", "app/api/crawls/route.ts", 0],
  ])("a failed read is not an empty list: %s in %s", async (code, file, count) => {
    expect(await refused("failed-read-as-empty", code, file)).toBe(count);
  });

  it.each([
    ['<Image src={src} alt="" fill />', 1],
    ['<VenueImage src={src} alt="" width={960} height={540} priority />', 1],
    ['<Image src={src} alt="" fill sizes="100vw" />', 0],
    ['<Image src="/i.png" alt="" width={24} height={24} fill={false} />', 0],
    ['<Image src="/brand/icon.svg" alt="" width={30} height={30} priority />', 0],
  ])("a large image names its sizes: %s", async (code, count) => {
    expect(await refused("image-sizes", `const a = ${code};`, PANEL)).toBe(count);
  });

  it.each([
    ['<script defer src="/map-first-paint-init.js" />', 1],
    ['<script async src="/map-first-paint-init.js" />', 0],
    ['<script src="/init.js" async={false} />', 1],
    ['<script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />', 0],
  ])("a script tag runs after a client navigation: %s", async (code, count) => {
    expect(await refused("script-source", `const a = ${code};`, PANEL)).toBe(count);
  });

  it.each([
    ["<p>{drop.venueId}</p>", PANEL, 1],
    ["<img alt={drop.venueId} src={drop.photo} />", PANEL, 1],
    ["<p>{venueId}</p>", PANEL, 1],
    ["<p>{drop?.venueId}</p>", PANEL, 1],
    ["<p>{drop.venueName ?? drop.venueId}</p>", PANEL, 1],
    ["<p>{drop.venueName}</p>", PANEL, 0],
    ["<p>{names[venueId]}</p>", PANEL, 0],
    ["<li key={drop.venueId}>{drop.venueName}</li>", PANEL, 0],
    ["<p>{row.venueId}</p>", "app/admin/Rows.tsx", 0],
  ])("a person never reads an internal id: %s in %s", async (code, file, count) => {
    expect(await refused("id-as-label", `const a = ${code};`, file)).toBe(count);
  });

  it.each([
    ["const label = `from £${price.toFixed(2)}`;", "lib/planCopy.ts", 1],
    ['const label = "€" + price;', "lib/planCopy.ts", 1],
    ["const a = <b>£{price}</b>;", PANEL, 1],
    ['const label = name + ": £" + price;', "lib/planCopy.ts", 1],
    ["const label = formatMoney(price, currency);", "lib/planCopy.ts", 0],
    ['const label = "Under £5";', "lib/planCopy.ts", 0],
    ["const label = `£${value.toFixed(2)}`;", "lib/formatGbp.ts", 0],
  ])("money takes the currency of its venue: %s in %s", async (code, file, count) => {
    expect(await refused("money-literal", code, file)).toBe(count);
  });

  it.each([
    ["const late = new Date().getHours() >= 23;", "lib/lastOrders.ts", 1],
    ["day.setHours(0, 0, 0, 0);", "app/borough/[slug]/page.tsx", 1],
    ["const hour = new Date().getUTCHours();", "lib/lastOrders.ts", 0],
    ["const month = calendar.getMonth(date);", "lib/lastOrders.ts", 0],
    ["const late = new Date().getHours() >= 23;", PANEL, 0],
    ['"use client";\nconst late = new Date().getHours() >= 23;', "app/tonight/Clock.tsx", 0],
    ['const at = date.toLocaleTimeString("en-GB", { hour: "2-digit" });', "lib/lastOrders.ts", 1],
    ['const at = date.toLocaleTimeString("en-GB", { hour: "2-digit", timeZone: "Europe/London" });', "lib/lastOrders.ts", 0],
    ['const at = date.toLocaleTimeString("en-GB", { "timeZone": "Europe/London" });', "lib/lastOrders.ts", 0],
    ["const late = new Date().getHours() >= 23;", "lib/deploymentEnv.ts", 1],
    ['const at = date.toLocaleString("en-GB", { hour: "2-digit" });', "lib/lastOrders.ts", 1],
    ['const at = new Intl.DateTimeFormat("en-GB", { hour: "2-digit" }).format(date);', "lib/lastOrders.ts", 1],
    ['const at = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", timeZone: "Europe/London" }).format(date);', "lib/lastOrders.ts", 0],
    ['const total = count.toLocaleString("en-GB");', "lib/lastOrders.ts", 0],
  ])("server code reads London time: %s in %s", async (code, file, count) => {
    expect(await refused("local-clock", code, file)).toBe(count);
  });

  it.each([
    ['if (process.env.NODE_ENV === "production") failClosed();', "lib/planStore.ts", 1],
    ['const local = process.env.NODE_ENV !== "production";', "app/api/ask/route.ts", 1],
    ['const live = process.env["NODE_ENV"] === "production";', "lib/planStore.ts", 1],
    ['const dev = process.env.NODE_ENV === "development";', "lib/planStore.ts", 0],
    ['const row = record.NODE_ENV === "production";', "lib/planStore.ts", 0],
    ['if (process.env.NODE_ENV === "production") failClosed();', "lib/deploymentEnv.ts", 0],
  ])("a preview is not production: %s in %s", async (code, file, count) => {
    expect(await refused("node-env-production", code, file)).toBe(count);
  });

  it("the count file holds only old sites of these rules", () => {
    expect(suppressionErrors({ "lib/a.ts": { "react-hooks/rules-of-hooks": { count: 1 } } })).toHaveLength(1);
    expect(suppressionErrors({ "lib/a.ts": { "past-bug/local-clock": { count: -5 } } })).toHaveLength(1);
    expect(suppressionErrors({ "lib/a.ts": { "past-bug/local-clock": {} as { count: number } } })).toHaveLength(1);
    expect(suppressionErrors({ "lib/a.ts": { "past-bug/local-clock": { count: 2 } } })).toEqual([]);
  });

  it("a count of old sites never rises above the base revision", () => {
    const before = { "lib/a.ts\tpast-bug/local-clock": 2, "lib/b.ts\tpast-bug/local-clock": 1 };
    expect(ratchetErrors(before, { "lib/a.ts\tpast-bug/local-clock": 1 })).toEqual([]);
    // One file loses a site and another gains one: the total is the same, and it is still a new site.
    expect(ratchetErrors(before, { "lib/a.ts\tpast-bug/local-clock": 3 })).toHaveLength(1);
    expect(ratchetErrors(before, { ...before, "lib/c.ts\tpast-bug/local-clock": 1 })).toHaveLength(1);
    expect(ratchetErrors(before, { "lib/moved.ts\tpast-bug/local-clock": 2 }, { "lib/moved.ts": "lib/a.ts" })).toEqual([]);
    expect(ratchetErrors(before, { "lib/a.ts\tpast-bug/local-clock": Number.NaN })).toHaveLength(1);
  });
});
