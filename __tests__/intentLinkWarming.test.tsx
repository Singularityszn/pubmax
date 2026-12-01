// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { prefetch } = vi.hoisted(() => ({ prefetch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ prefetch }) }));
vi.mock("next/link", () => ({
  useLinkStatus: () => ({ pending: false }),
  default: ({ prefetch: automaticPrefetch, ...props }: { href: string; prefetch?: boolean; children?: ReactNode }) => {
    expect(automaticPrefetch).toBe(false);
    return createElement("a", props);
  },
}));
import IntentLink from "@/components/nav/IntentLink";
import CuratedWalkCard from "@/components/crawls/CuratedWalkCard";
import { curatedCrawls } from "@/lib/curatedCrawls";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  prefetch.mockClear();
});

it("leaves Christmas walk navigation uncached on hover, focus, press and touch", async () => {
  const crawl = curatedCrawls.find((entry) => entry.id === "london-christmas-walk")!;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(CuratedWalkCard, { crawl, walk: crawl.walk! })));
    const link = host.querySelector<HTMLAnchorElement>(".curatedPlanBtn")!;
    const target = new URL(link.href);
    expect(target.pathname).toBe("/map");
    expect(target.searchParams.get("crawl")).toBe("london-christmas-walk");
    await act(async () => {
      link.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
      link.focus();
      link.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      link.dispatchEvent(new Event("touchstart", { bubbles: true }));
    });
    expect(prefetch).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("warms sibling Social queries on hover and keeps repeated intent deduped", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement("div", null,
      createElement(IntentLink, { href: "/social?tab=discover#main" }, "Pubs & pints"),
      createElement(IntentLink, { href: "/social?feed=nearby" }, "Nearby"),
    )));
    const links = host.querySelectorAll("a");
    await act(async () => {
      links[0]?.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
      links[1]?.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
      links[0]?.focus();
    });
    expect(prefetch.mock.calls).toEqual([
      ["/social?tab=discover", expect.objectContaining({ onInvalidate: expect.any(Function) })],
      ["/social?feed=nearby", expect.objectContaining({ onInvalidate: expect.any(Function) })],
    ]);
    expect(links[0]?.getAttribute("href")).toBe("/social?tab=discover#main");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
