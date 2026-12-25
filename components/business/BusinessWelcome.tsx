import type { Route } from "next";
import Link from "next/link";

import SignInScene from "@/components/auth/SignInScene";
import { Button } from "@/components/ui/button";
import Screen from "@/components/ui/screen";
import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/siteContact";

/** Each line is something the product does today. Looks, directions and plans are counts of each, never of separate people. */
const HELP: readonly { title: string; text: string }[] = [
  {
    title: "People find you",
    text: "Locals and visitors look here for a cheap pint, a deal tonight or a pub near their station. We show them yours.",
  },
  {
    title: "Regulars come back",
    text: "They show a code at your bar each time they visit. You choose what they earn, such as a free snack after 5 visits.",
  },
  {
    title: "You see if it’s working",
    text: "Your page shows how often people looked at your pub, asked for directions and put you in a plan, and how many visits you confirmed at the bar. You see this week and last week.",
  },
  {
    title: "Groups ask for a table",
    text: "Coming soon. Parties of 6 to 20 will send you the day, the time and how many. You say yes or no.",
  },
];

/** Nobody is charged yet, so every pub we confirm has the whole of Pro. A plan lists only what a pub can use today, or says it is coming. */
const PLANS: readonly { name: string; monthly: number; note?: string; gets: readonly string[] }[] = [
  {
    name: "Free",
    monthly: 0,
    gets: ["Your pub on our map", "How often people look at it and ask for directions"],
  },
  {
    name: "Pro",
    monthly: 49,
    note: "Your first month is free. We ask before we charge you.",
    gets: [
      "Everything in Free",
      "Rewards for your regulars",
      "How many plans include your pub, and how many visits you confirmed",
      "Table requests from groups, coming soon",
    ],
  },
  {
    name: "Max",
    monthly: 99,
    note: "Coming later.",
    gets: ["Everything in Pro", "How many people come back", "How you compare with pubs near you", "All your pubs added up"],
  },
];

const STEPS = [
  "Find your pub.",
  "Show us you run it. A work email, a phone number or paperwork will do.",
  "We check, then your page opens.",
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
          title="Get more people into your pub"
          lede="People use PUBMAXX to choose where to drink. We help them find you, and show you how it’s going."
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
        <figcaption>This is an example pub. Table requests are coming soon.</figcaption>
      </figure>
      <section className="businessHelp" aria-labelledby="business-help">
        <h2 id="business-help">How we help</h2>
        <dl>
          {HELP.map(({ title, text }) => (
            <div key={title}>
              <dt>{title}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        <p>No pub can pay to come up first. When people sort by cheapest, a lower price puts you higher.</p>
      </section>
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
      </section>
      <div className="businessStart">
        <section aria-labelledby="business-start">
          <h2 id="business-start">How to start</h2>
          <ol>{STEPS.map((step) => <li key={step}>{step}</li>)}</ol>
        </section>
        <section aria-labelledby="business-talk">
          <h2 id="business-talk">Talk to us</h2>
          <p>Email {CONTACT_EMAIL} with your pub’s name and a good time, and we’ll ring you.</p>
          <a className="businessLink" href={CALL_MAILTO}>Ask for a call</a>
        </section>
      </div>
    </>
  );
}
