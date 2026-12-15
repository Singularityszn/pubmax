import Link from "next/link";
import SiteNav from "@/components/nav/SiteNav";
import Kicker from "@/components/ui/kicker";
import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/siteContact";
import { infoPageMetadata } from "@/lib/infoPageMetadata";

import "../legal.css";

export const metadata = infoPageMetadata(
  "/help",
  "Help",
  "Get in touch with PUBMAXX, report a post or person, or find out how to delete your account.",
);

export default function HelpPage() {
  return (
    <>
      <SiteNav />
      <main id="main" className="legalPage">
        <header className="legalHead">
          <Kicker>Here to help</Kicker>
          <h1 className="legalTitle">Help</h1>
          <p className="legalLede">Need a hand? Email <a className="legalLink" href={CONTACT_MAILTO}>{CONTACT_EMAIL}</a>.</p>
        </header>
        <section className="legalSection">
          <h2>Stay safe</h2>
          <p>Meet in a public place, tell a mate where you are going and drink within your limits. In an emergency, call 999.</p>
        </section>
        <section className="legalSection">
          <h2>Report a post or person</h2>
          <p>To report a post, select its flag and choose a reason. To report a person, open their profile or crew page and choose Report followed by their handle, or Report someone.</p>
        </section>
        <section className="legalSection">
          <h2>Your account</h2>
          <p><Link href="/account/delete" className="legalLink">Delete your account</Link></p>
        </section>
      </main>
    </>
  );
}
