import type { Route } from "next";
import { describe, expect, it } from "vitest";
import { buildTabs, shouldShowMobileTabBar } from "@/components/nav/MobileTabBar";
import { navPathMatches } from "@/components/nav/navigationModel";
import { socialSurfaceName } from "@/lib/socialLaunch";
import { defined } from "@/__tests__/helpers/defined";

function activeLabel(pathname: string): string | undefined {
  const tabs = buildTabs();
  return tabs.find((tab) => navPathMatches(pathname, tab.match ?? [tab.href]))?.label;
}

describe("mobile tab bar contract", () => {
  it("shows the app tab bar on every route, including the landing pathname", () => {
    expect(shouldShowMobileTabBar("/")).toBe(true);
    expect(shouldShowMobileTabBar("/pal/chat")).toBe(true);
    expect(shouldShowMobileTabBar("/near")).toBe(true);
    expect(shouldShowMobileTabBar("/map")).toBe(true);
    expect(shouldShowMobileTabBar("/plan")).toBe(true);
    expect(shouldShowMobileTabBar("/places")).toBe(true);
    expect(shouldShowMobileTabBar("/area/clapham/drink/guinness")).toBe(true);
  });

  it("renders four tabs in the loop order", () => {
    const tabs = buildTabs();
    expect(tabs.map((tab) => tab.label)).toEqual(["Nearby", "Tonight", "Plans", "Social"]);
    expect(tabs.map((tab) => tab.key)).toEqual(["map", "now", "plan", "social"]);
  });

  it("names every tab on the link itself, so hiding the word at large text costs nothing", () => {
    for (const tab of buildTabs()) expect(tab.ariaLabel).toBe(tab.label);
    for (const tab of buildTabs()) expect(tab.preview).toBe(false);
  });

  it("names Social for its launch state without cutting the word short", () => {
    const social = buildTabs("/nearby", socialSurfaceName(false)).find(
      (tab) => tab.key === "social",
    );
    expect(social).toMatchObject({ label: "Social", ariaLabel: "Social preview", preview: true, href: "/social" });
  });

  it("keeps Moment, Places and Out out of the dock", () => {
    const tabs = buildTabs();
    expect(tabs.some((tab) => tab.label === "Moment")).toBe(false);
    expect(tabs.some((tab) => tab.href.startsWith("/moment"))).toBe(false);
    expect(tabs.map((tab) => tab.key as string)).not.toContain("moment");
    expect(tabs.some((tab) => tab.href.startsWith("/places"))).toBe(false);
    expect(tabs.some((tab) => tab.href.startsWith("/out"))).toBe(false);
  });

  it("routes every tab to its owned destination", () => {
    const tabs = buildTabs();
    const byLabel = Object.fromEntries(tabs.map((tab) => [tab.label, tab]));
    expect(defined(byLabel.Tonight).href).toBe("/tonight");
    expect(defined(byLabel.Tonight).match).toEqual(["/today", "/tonight"]);
    expect(defined(byLabel.Nearby).href).toBe("/nearby");
    expect(defined(byLabel.Plans).href).toBe("/plan");
    expect(defined(byLabel.Social).href).toBe("/social");
  });

  it("accepts the automatic daytime destination without changing the tab name", () => {
    expect(buildTabs("/nearby", "Social", "/today").find((tab) => tab.key === "now"))
      .toMatchObject({ href: "/today", label: "Tonight", ariaLabel: "Tonight" });
  });

  it("preserves the saved Plan map handoff", () => {
    const tabs = buildTabs("/map/glasgow?pubs=one,two" as Route);
    expect(tabs.find((tab) => tab.label === "Nearby")?.href).toBe("/map/glasgow?pubs=one,two");
  });

  it("marks each door on its own routes, and the folded doors light nothing", () => {
    expect(activeLabel("/today")).toBe("Tonight");
    expect(activeLabel("/today/highlights")).toBe("Tonight");
    expect(activeLabel("/tonight")).toBe("Tonight");
    expect(activeLabel("/plan")).toBe("Plans");
    expect(activeLabel("/plan/abc123")).toBe("Plans");
    // /out never renders (it 308s to /tonight) and /places is a setting.
    expect(activeLabel("/out")).toBeUndefined();
    expect(activeLabel("/places")).toBeUndefined();
    expect(activeLabel("/choose-city")).toBeUndefined();
    expect(activeLabel("/social")).toBe("Social");
    expect(activeLabel("/feed")).toBe("Social");
    expect(activeLabel("/crawls/soho")).toBe("Plans");
    expect(activeLabel("/crawls")).toBe("Plans");
    expect(activeLabel("/moment")).toBeUndefined();
    expect(activeLabel("/nearby")).toBe("Nearby");
    expect(activeLabel("/near")).toBe("Nearby");
    expect(activeLabel("/map")).toBe("Nearby");
    expect(activeLabel("/map/manchester")).toBe("Nearby");
    // The Pal is a door in the top bar, never a tab, so its page lights none.
    expect(activeLabel("/pal")).toBeUndefined();
  });
});
