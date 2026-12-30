import type { Metadata } from "next";
import Link from "next/link";

import SiteNav from "@/components/nav/SiteNav";
import Screen from "@/components/ui/screen";
import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/siteContact";

import "./feedback.css";

const FEEDBACK_SUBJECT = "PUBMAXX feedback";
const FEEDBACK_MAILTO = `${CONTACT_MAILTO}?subject=${encodeURIComponent(FEEDBACK_SUBJECT)}`;

export const metadata: Metadata = {
  title: "Send feedback",
  description: "Tell us what needs fixing or what would make PUBMAXX more useful.",
  alternates: { canonical: "/feedback" },
};

export default function FeedbackPage() {
  return (
    <>
      <SiteNav />
      <Screen
        as="main"
        id="main"
        className="feedbackPage"
        title="Tell us what needs a fix."
        titleId="feedback-title"
        primary={<a href={FEEDBACK_MAILTO}>Open email draft</a>}
        secondary={<Link href="/u/you">Back to You</Link>}
      >
        <p className="feedbackNote">
          The draft leaves out your account, location and page address.
        </p>
        <section className="feedbackFallback" aria-labelledby="feedback-fallback-title">
          <h2 id="feedback-fallback-title">No email app?</h2>
          <p>
            Use the subject &ldquo;{FEEDBACK_SUBJECT}&rdquo;.
          </p>
          <p className="feedbackEmail">{CONTACT_EMAIL}</p>
          <p>
            Tell us what happened. Leave out passwords and private details.
          </p>
        </section>
      </Screen>
    </>
  );
}
