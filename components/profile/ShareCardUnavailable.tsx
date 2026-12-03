import Link from "next/link";

import SiteNav from "@/components/nav/SiteNav";
import EmptyState from "@/components/ui/empty-state";

// A share card whose account has left. The page has started to stream, so it
// cannot set a status and says so in the body instead. With a configured key
// the proxy answers a forged link with the 404 page. Keyless dev lands here.
export default function ShareCardUnavailable() {
  return (
    <div className="lp profilePage">
      <SiteNav active="profile" />
      <main id="main" className="container profileMain">
        <EmptyState
          pageHeading
          title="This card is no longer available."
          action={<Link prefetch={false} href="/map">Explore the map</Link>}
        />
      </main>
    </div>
  );
}
