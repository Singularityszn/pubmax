// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import MobileTflPanel from "@/components/mobile/MobileTflPanel";
import { useMobileTflStatus } from "@/components/mobile/useMobileTflStatus";
import { clearSurfaceCache, writeSurfaceSnapshot } from "@/lib/surfaceDataCache";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOTHING = { asOf: "2026-12-21T10:00:00Z", weather: null, tubeLines: [], signals: [] };
const answer = vi.fn<() => Promise<Response>>();
let container: HTMLDivElement;
let root: Root;

const Panel = () => createElement(MobileTflPanel, { status: useMobileTflStatus("london") });

const open = () => act(async () => root.render(createElement(Panel)));
const shows = (text: string) => vi.waitFor(async () => {
  await act(async () => undefined);
  expect(container.textContent).toContain(text);
});

const pressRetry = () => act(async () => {
  const retry = container.querySelector("button")!;
  retry.focus();
  retry.click();
});

beforeEach(() => {
  clearSurfaceCache();
  answer.mockReset();
  vi.stubGlobal("fetch", () => answer());
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it.each([
  ["the route could not reach TfL", { ...NOTHING, asOf: null, error: "CityMCP request failed" }],
  ["the route only has an old answer with nothing in it", { ...NOTHING, stale: true }],
  ["the answer came without its lines", { ...NOTHING, tubeLines: undefined }],
])("does not call the lines clear when %s, and checks again on Retry", async (_case, body) => {
  answer.mockImplementation(async () => Response.json(body));
  await open();
  await shows("We couldn't check TfL updates.");
  expect(container.textContent).not.toContain("Nothing disrupting");

  answer.mockImplementation(async () => Response.json({ ...NOTHING, tubeLines: [{ line: "Victoria", status: "Severe Delays" }] }));
  await pressRetry();
  await shows("Victoria");
  expect(container.textContent).not.toContain("couldn't check");
});

it("keeps its words when TfL answered and nothing is disrupted", async () => {
  answer.mockImplementation(async () => Response.json(NOTHING));
  await open();
  await shows("Nothing disrupting tonight.");
});

it("keeps a disruption that arrived without the lines, says so, and reads the lines on Retry", async () => {
  const signals = [{ headline: "Victoria line part closure", kind: "transport" }];
  // The city banner reads the same address, so its copy is what the panel opens on.
  writeSurfaceSnapshot("/api/citymcp/status", { ...NOTHING, tubeLines: undefined, signals });
  await open();
  await shows("We couldn't check every TfL line.");
  expect(container.textContent).toContain("Victoria line part closure");

  answer.mockImplementation(async () => Response.json({ ...NOTHING, tubeLines: undefined, signals }));
  await pressRetry();
  await shows("We couldn't check every TfL line.");
  expect(answer).toHaveBeenCalled();

  clearSurfaceCache();
  answer.mockImplementation(async () => new Response(null, { status: 503 }));
  await pressRetry();
  await shows("We couldn't check every TfL line.");
  expect(container.textContent).toContain("Victoria line part closure");

  answer.mockImplementation(async () => Response.json({ ...NOTHING, signals }));
  await pressRetry();
  await vi.waitFor(async () => {
    await act(async () => undefined);
    expect(container.textContent).not.toContain("couldn't check");
  });
  expect(container.textContent).toContain("Victoria line part closure");
});

it("keeps the keyboard in the panel when Retry leaves with its answer", async () => {
  answer.mockImplementation(async () => new Response(null, { status: 503 }));
  await open();
  await shows("We couldn't check TfL updates.");
  answer.mockImplementation(async () => Response.json(NOTHING));
  await pressRetry();
  await shows("Nothing disrupting tonight.");
  expect(document.activeElement).toBe(container.querySelector('[aria-label="TfL updates"]'));
});
