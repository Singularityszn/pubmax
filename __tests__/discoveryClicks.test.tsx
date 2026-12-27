// @vitest-environment jsdom
import Link from "next/link";
import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import GuidePubClicks from "@/components/guides/GuidePubClicks";
import BookingClickAnalytics from "@/components/pubs/BookingClickAnalytics";
import PlanSignInShown from "@/components/plan/PlanSignInShown";
import { trackEvent } from "@/lib/analytics";
import { sanitizeEvent } from "@/lib/analyticsEvents";

vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));

it("counts a mounted prompt and deliberate taps once, without sending destinations", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    act(() => root.render(
      <StrictMode>
        <PlanSignInShown />
        <BookingClickAnalytics />
        <GuidePubClicks />
        <div className="boroughPage">
          <Link prefetch={false} href="/map?q=Camden">Browse</Link>
          <Link prefetch={false} href="/map?sel=venue-test"><span>See the pub</span></Link>
          <Link prefetch={false} href="/stations">All stations</Link>
          <Link prefetch={false} href="/pubs">All pubs</Link>
          <Link prefetch={false} href="/pubs/venue-test#ledger"><span>Pub prices</span></Link>
          <Link prefetch={false} href="/plan?build=1" data-guide-plan><span>Plan a night here</span></Link>
        </div>
        <div className="guidesNights">
          <Link prefetch={false} href="/pubs/venue-test">View pub</Link>
          <a href="https://example.org/book">View spaces</a>
        </div>
        <main data-pub-guide="">
          <Link prefetch={false} href="/plan?build=1" data-guide-plan><span>Plan a night</span></Link>
          <Link prefetch={false} href="/pubs/venue-test#ledger"><span>Guinness</span></Link>
          <Link prefetch={false} href="/map?sel=venue-test&brand=guinness">See this pint</Link>
          <Link prefetch={false} href="/map?sel=venue-test&brand=guinness&log=1">Log a price</Link>
          <Link prefetch={false} href="/map?brand=guinness">Browse Guinness</Link>
          <Link prefetch={false} href="/map?sel=">Browse pubs</Link>
          <a href="https://example.org/pubs/test">External</a>
        </main>
        <Link prefetch={false} href="/pubs/venue-test">Outside the guide</Link>
        <a data-pub-action="prices" href="#pub-drinks-title"><span>Drink prices</span></a>
        <a data-pub-action="prices" href="#pub-pints-title">Pint prices</a>
        <a data-pub-action="menu">Menu</a>
        <a data-pub-action="cheaper">Cheaper nearby</a>
        <a data-pub-action="guide">All Camden pints by price</a>
        <a data-pub-action="map">Open on the map</a>
        <a data-pub-action="directions">Directions</a>
        <a data-pub-action="plan">Plan</a>
      </StrictMode>,
    ));
    host.addEventListener("click", (event) => event.preventDefault());
    for (const link of host.querySelectorAll("a")) (link.querySelector("span") ?? link).click();
    expect(vi.mocked(trackEvent).mock.calls).toEqual([
      ["plan_sign_in_shown"], ["guide_pub_clicked"], ["guide_pub_clicked"], ["pub_plan_clicked"], ["guide_pub_clicked"],
      ["pub_plan_clicked"], ["guide_pub_clicked"], ["guide_pub_clicked"], ["pub_price_list_clicked"],
      ["pub_price_list_clicked"], ["pub_menu_clicked"], ["pub_cheaper_clicked"], ["pub_guide_clicked"], ["pub_map_clicked"],
      ["pub_directions_clicked"], ["pub_plan_clicked"],
    ]);
    for (const [name] of vi.mocked(trackEvent).mock.calls) {
      expect(sanitizeEvent(name, { venueId: "private", url: "/private", account: "signed_in" }))
        .toEqual({ name, props: {} });
    }
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
