import type { Route } from "next";
import Link from "next/link";
import { BRAND_NAME } from "@/lib/brandNaming";
import { OPTIONAL_BILL_LINE } from "@/lib/pintDropReceipt";
import { LOG_PRICE_DOOR_LABEL } from "@/lib/logPriceDoorLabel";

type Question = { id: string; question: string; answer: string; link?: { href: Route; label: string } };

const LANDING_FAQ: readonly Question[] = [
  {
    id: "how-it-works",
    question: `How does ${BRAND_NAME} work?`,
    answer:
      "Find nearby pubs, compare pint prices and share a plan with friends.",
    link: { href: "/borough", label: "Compare cheap drinks in London" },
  },
  {
    id: "cheap-pints",
    question: "How do I find cheap pints near me?",
    answer:
      "Choose a London area or use your location to compare listed pint prices. The cheapest come first.",
    link: { href: "/near", label: "Find my pint" },
  },
  {
    id: "nearby",
    question: "Where can I find pubs and bars near me?",
    answer:
      "Search for your nearest London station to see what's within 1 km. You can browse without sharing your location.",
    link: { href: "/stations", label: "Browse by station" },
  },
  {
    id: "save-a-pub",
    question: "Can I save a pub for later?",
    answer:
      "Open a pub on the map and tap Want to visit. Sign in to keep your picks for the next night out.",
    link: { href: "/login?mode=signup", label: "Create a free account" },
  },
  {
    id: "log-a-price",
    question: "How do I log a price?",
    answer:
      `Open a pub on the map, tap ${LOG_PRICE_DOOR_LABEL} and enter the price, sign in if asked, then tap Log it. ${OPTIONAL_BILL_LINE}`,
  },
];

export default function LandingFaq() {
  return (
    <section className="lpFaq" id="faq" aria-labelledby="lp-faq-title">
      <h2 className="lpFaqTitle" id="lp-faq-title">
        Common questions
      </h2>
      <div className="lpFaqList">
        {LANDING_FAQ.map((entry) => (
          <details key={entry.id} id={entry.id} className="lpFaqRow">
            <summary className="lpFaqQuestion">{entry.question}</summary>
            <div className="lpFaqAnswer">
              {entry.answer}
              {entry.link && <div>
                {/* A client navigation to /login opens the generic sign-in sheet. */}
                {entry.id === "save-a-pub"
                  ? <a className="lpTextLink" href={entry.link.href}>{entry.link.label}</a>
                  : <Link<string> prefetch={false} className="lpTextLink" href={entry.link.href}>{entry.link.label}</Link>}
              </div>}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
