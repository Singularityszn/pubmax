import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { describe, expect, it, vi } from "vitest";

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ prefetch: () => Promise.resolve() }),
}));
vi.mock("@/components/auth/SignInButton", () => ({ default: () => null }));
vi.mock("@/components/nav/MessagesLink", () => ({ default: () => null }));
vi.mock("@/components/nav/NotificationBell", () => ({ default: () => null }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));

import BoroughPhoto from "@/app/borough/[slug]/BoroughPhoto";
import BoroughScreen from "@/app/borough/BoroughScreen";
import { LANDING_PHOTOS } from "@/lib/landingImagery";
import { defined } from "@/__tests__/helpers/defined";

describe("a borough chapter carries its own photograph", () => {
  it("renders the band, its credit and its alt text", () => {
    const html = renderToStaticMarkup(
      createElement(BoroughPhoto, { borough: "Camden" }),
    );
    expect(html).toContain("placePhoto boroughPhoto");
    expect(html).toContain("/landing/london/camden-lock-640.avif 640w");
    expect(html).toContain(defined(LANDING_PHOTOS["camden-lock"]).credit.author);
    expect(html).not.toContain("No photo yet");
  });

  it("renders no photograph on the index, which is a directory rather than a place", () => {
    const html = renderToStaticMarkup(
      createElement(BoroughScreen, {
        kicker: "London",
        title: "Every London borough.",
        titleId: "boroughHeading",
        mapHref: "/map",
        mapLabel: "Open the map",
      }),
    );
    expect(html).not.toContain("landingPhoto");
    expect(html).not.toContain("placePhoto");
    expect(html).not.toContain("<picture");
  });
});
