import type { Route } from "next";
import Link from "next/link";

import SignInScene from "@/components/auth/SignInScene";
import { Button } from "@/components/ui/button";
import Screen from "@/components/ui/screen";
import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/siteContact";

/** Nobody is charged yet, so every pub we confirm has the whole of Pro. A plan lists only what a pub can use today, or says it is coming. */
const PLANS: readonly { name: string; monthly: number; note?: string; gets: readonly string[] }[] = [
  {
    name: "Free",
    monthly: 0,
    gets: ["Your pub on the map", "How many people looked you up and asked the way this week"],
  },
  {
    name: "Pro",
    monthly: 49,
    note: "Your first month is free. We ask you before we charge anything.",
    gets: [
      "Everything in Free",
      "Table requests you answer in one tap",
      "Rewards for regulars, who show a code at your bar",
      "How many people planned a night with you and came, next to the week before",
    ],
  },
  {
    name: "Max",
    monthly: 99,
    note: "Coming later.",
    gets: ["Everything in Pro", "How many guests come back", "How you compare with pubs near you", "All your pubs added up"],
  },
];

const STEPS = [
  "Find your pub.",
  "Show us you run it, by email, phone or paperwork.",
  "We check. Your page opens when we say yes.",
] as const;

const CALL_MAILTO = `${CONTACT_MAILTO}?subject=${encodeURIComponent("A call about my pub")}&body=${encodeURIComponent(
  "Pub name:\nPhone number:\nGood days and times to call:\n",
)}`;

/** Heights of the two crops, in CSS pixels. */
const WIDE = 594;
const PHONE = 554;

const THEMES = ["light", "dark"] as const;

/** What a pub gets, what it costs and how it gets in. Everybody who is not signed in at /business meets this. */
export default function BusinessWelcome({ signUp }: { signUp: Route }) {
  return (
    <>
      <div className="businessWelcome">
        <SignInScene />
        <Screen
          as="div"
          title="See who wants to come to your pub"
          lede="One page for your table requests, your regulars and your numbers."
        >
          <div className="businessWelcomeAction">
            <Button asChild size="large" shape="pill" data-primary-action="">
              <Link<string> href={signUp}>Set up your pub</Link>
            </Button>
          </div>
        </Screen>
      </div>
      <figure className="businessLook">
        {THEMES.map((theme) => (
          <picture key={theme} data-look={theme}>
            <source media="(max-width: 640px)" srcSet={`/landing/business/today-${theme}-phone.webp`} width={390} height={PHONE} />
            <img src={`/landing/business/today-${theme}.webp`} width={1024} height={WIDE} loading="lazy" decoding="async"
              alt="A pub’s page, with table requests to answer and the last 7 days in numbers" />
          </picture>
        ))}
        <figcaption>This is an example pub.</figcaption>
      </figure>
      <section className="businessPlans" aria-labelledby="business-plans">
        <h2 id="business-plans">Plans</h2>
        <ul>
          {PLANS.map(({ name, monthly, note, gets }) => (
            <li key={name}>
              <h3>{name}</h3>
              <p><strong>£{monthly}</strong>{monthly > 0 ? " a month for each pub" : null}</p>
              {note ? <p>{note}</p> : null}
              <ul>{gets.map((get) => <li key={get}>{get}</li>)}</ul>
            </li>
          ))}
        </ul>
        <p>Drinkers never pay, and no pub can pay to rank higher.</p>
      </section>
      <div className="businessStart">
        <section aria-labelledby="business-start">
          <h2 id="business-start">How to start</h2>
          <ol>{STEPS.map((step) => <li key={step}>{step}</li>)}</ol>
        </section>
        <section aria-labelledby="business-talk">
          <h2 id="business-talk">Talk to us</h2>
          <p>Tell us your pub and a good time, and we will call you. Or write to {CONTACT_EMAIL}.</p>
          <a className="businessLink" href={CALL_MAILTO}>Ask for a call</a>
        </section>
      </div>
    </>
  );
}
