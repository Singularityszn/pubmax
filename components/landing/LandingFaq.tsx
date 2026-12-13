import { BRAND_NAME } from "@/lib/brandNaming";
import { OPTIONAL_BILL_LINE } from "@/lib/pintDropReceipt";
import { LOG_PRICE_DOOR_LABEL } from "@/lib/logPriceDoorLabel";

type Question = { id: string; question: string; answer: string };

export const LANDING_FAQ: readonly Question[] = [
  {
    id: "how-it-works",
    question: `How does ${BRAND_NAME} work?`,
    answer:
      "Find nearby pubs, compare pint prices and share a plan with friends.",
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
        Questions people ask
      </h2>
      <dl className="lpFaqList">
        {LANDING_FAQ.map((entry) => (
          <div key={entry.id} className="lpFaqRow">
            <dt className="lpFaqQuestion">{entry.question}</dt>
            <dd className="lpFaqAnswer">{entry.answer}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
