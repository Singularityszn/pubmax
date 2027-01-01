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
  description: "Email us a problem or an idea.",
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
        title="Send feedback"
        titleId="feedback-title"
        primary={<a href={FEEDBACK_MAILTO}>Open email</a>}
        secondary={<Link href="/u/you">Back to profile</Link>}
      >
        <p className="feedbackNote">
          The email doesn&apos;t include your account, location or page address.
        </p>
        <section className="feedbackFallback" aria-labelledby="feedback-fallback-title">
          <h2 id="feedback-fallback-title">No email app?</h2>
          <p>
            Use the subject &ldquo;{FEEDBACK_SUBJECT}&rdquo;.
          </p>
          <p className="feedbackEmail">{CONTACT_EMAIL}</p>
          <p>
            Leave out passwords and private details.
          </p>
        </section>
      </Screen>
    </>
  );
}
