// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/components/plan/planReceiptCanvas", () => ({
  drawPlanReceipt: () => ({ toBlob: (done: (blob: Blob) => void) => done(new Blob(["png"], { type: "image/png" })) }),
}));

import PlanReceipt from "@/components/plan/PlanReceipt";

const PLAN_ID = "6ab5ca40-836b-4970-9477-d1779fdd31ab";
const stops = [{ venueName: "The Lamb" }, { venueName: "The Harp" }];
let host: HTMLDivElement;
let root: Root;

function button(text: string) {
  return [...document.querySelectorAll("button")].find((candidate) => candidate.textContent === text) ?? null;
}

async function press(text: string) {
  await act(async () => { button(text)!.click(); });
  await act(async () => { await Promise.resolve(); });
}

async function render(prices: (number | null)[]) {
  await act(async () => {
    root.render(createElement(PlanReceipt, { title: "Covent Garden crawl", drinkName: "Pints", stops, prices }));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  URL.createObjectURL = vi.fn(() => "blob:receipt");
  URL.revokeObjectURL = vi.fn();
  window.history.replaceState(null, "", `/plan/${PLAN_ID}`);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.unstubAllGlobals();
});

it("shares the image with the site, never a plan link", async () => {
  const share = vi.fn<(data: ShareData) => Promise<void>>(async () => undefined);
  vi.stubGlobal("navigator", { canShare: (data: ShareData) => Boolean(data.files?.length), share });
  await render([620, 580]);
  await press("Get the receipt");
  await press("Share it");

  expect(share).toHaveBeenCalledTimes(1);
  const data = share.mock.calls[0]![0];
  expect(data.files).toHaveLength(1);
  expect(data.url).toBe(window.location.origin);
  expect(JSON.stringify([data.url, data.text, data.title])).not.toContain(PLAN_ID);
  expect(host.textContent).toContain("Receipt shared");
});

it("saves the image when the share sheet cannot carry a file", async () => {
  // The Android shell's share bridge accepts text and drops files.
  const share = vi.fn(async () => undefined);
  vi.stubGlobal("navigator", { canShare: (data: ShareData) => Boolean(data.title || data.text || data.url), share });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  await render([620, 580]);
  await press("Get the receipt");
  await press("Share it");

  expect(share).not.toHaveBeenCalled();
  expect(click).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain("Receipt saved");
  click.mockRestore();
});

it("drops a made receipt when the route or its prices change", async () => {
  vi.stubGlobal("navigator", {});
  await render([620, 580]);
  await press("Get the receipt");
  expect(host.querySelector("img")?.alt).toContain("£12.00 a head");

  await render([620, 700]);
  expect(host.querySelector("img")).toBeNull();
  expect(button("Get the receipt")).not.toBeNull();
});
