import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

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
    ['<Image src={src} alt="" fill />', 1],
    ['<VenueImage src={src} alt="" width={960} height={540} priority />', 1],
    ['<Image src={src} alt="" width={960} height={540} preload />', 1],
    ['<Image src="/i.png" alt="" priority width={wide >= 768 ? 32 : 24} height={24} />', 0],
    ['<PintImage size={16} fill={on ? "currentColor" : "none"} />', 0],
    ['<PintImage size={16} fill={colour} />', 0],
    ['<Image src={src} alt="" fill={true} />', 1],
    ['<Image src="/loading.gif" alt="" fill unoptimized />', 0],
    ['<Image src={src} alt="" width={960} height={540} preload={false} />', 0],
    ['<Image src={src} alt="" width="960" height="540" priority />', 1],
    ['<Image src={src} alt="" width="96" height="54" priority />', 0],
    ['<Image src={src} alt="" fill sizes="100vw" />', 0],
    ['<Image src="/i.png" alt="" width={24} height={24} fill={false} />', 0],
    ['<PintImage size={16} fill="currentColor" />', 0],
    ['<Image src="/brand/icon.svg" alt="" width={30} height={30} priority />', 0],
  ])("a large image names its sizes: %s", async (code, count) => {
    expect(await refused("image-sizes", `const a = ${code};`, PANEL)).toBe(count);
  });

  it.each([
    ['<script defer src="/map-first-paint-init.js" />', 1],
    ['<script async src="/map-first-paint-init.js" />', 0],
    ['<script src="/init.js" async={false} />', 1],
    ['<script {...attrs} src="/init.js" />', 0],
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
    ["<img alt={drop.venueName || drop.venueId} src={drop.photo} />", PANEL, 1],
    ["<div>{venueId && <VenueCard id={venueId} />}</div>", PANEL, 0],
    ["<p>{drop && drop.venueId}</p>", PANEL, 1],
    ["<div>{error || (venueId && <VenueCard id={venueId} />)}</div>", PANEL, 0],
    ["<div>{drop.venueId ?? drop.venueName}</div>", PANEL, 1],
    ["<p>{drop.venueName}</p>", PANEL, 0],
    ["<p>{names[venueId]}</p>", PANEL, 0],
    ["<li key={drop.venueId}>{drop.venueName}</li>", PANEL, 0],
    ["<p>{row.venueId}</p>", "app/admin/Rows.tsx", 0],
  ])("a person never reads an internal id: %s in %s", async (code, file, count) => {
    expect(await refused("id-as-label", `const a = ${code};`, file)).toBe(count);
  });
});
