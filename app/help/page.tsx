import Link from "next/link";
import SiteNav from "@/components/nav/SiteNav";
import Kicker from "@/components/ui/kicker";
import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/siteContact";
import { infoPageMetadata } from "@/lib/infoPageMetadata";

import "../legal.css";

export const metadata = infoPageMetadata(
  "/help",
  "Help",
  "Get help with PUBMAXX. Find the pint price map, plan a pub crawl budget, report a problem or manage your account.",
);

export default function HelpPage() {
  return (
    <>
      <SiteNav />
      <main id="main" className="legalPage">
        <header className="legalHead">
          <Kicker>PUBMAXX support</Kicker>
          <h1 className="legalTitle">Help</h1>
          <p className="legalLede">Email <a className="legalLink" href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.</p>
        </header>
        <section className="legalSection">
          <h2 className="legalH2">Plan a night out</h2>
          <p className="legalBody">
            <Link href="/map" prefetch={false} className="legalLink">Compare pint prices on the map</Link>
          </p>
          <p className="legalBody">
            <Link href="/pub-crawl-cost" prefetch={false} className="legalLink">Work out your pub crawl budget</Link>
          </p>
        </section>
        <section className="legalSection">
          <h2 className="legalH2">Stay safe</h2>
          <p className="legalBody">Meet in a public place, tell a friend where you are going and drink within your limits. In an emergency, call 999.</p>
        </section>
        <section className="legalSection">
          <h2 className="legalH2">Report a post or person</h2>
          <p className="legalBody">To report a post, tap its flag and choose a reason. To report a person, or their profile or cover photo, open their profile or group page and tap Report.</p>
        </section>
        <section className="legalSection">
          <h2 className="legalH2">Your account</h2>
          <p className="legalBody"><Link href="/account/delete" className="legalLink">Delete your account</Link></p>
        </section>
      </main>
    </>
  );
}
