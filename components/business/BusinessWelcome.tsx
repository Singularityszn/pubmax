import type { Route } from "next";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import SignInScene from "@/components/auth/SignInScene";
import { AskForCall } from "@/components/business/BusinessTalk";
import { lazyPanel } from "@/components/map/lazyPanel";
import { Button } from "@/components/ui/button";
import Screen from "@/components/ui/screen";
import { RETURNING_GUESTS_MIN } from "@/lib/businessSummary";
import { CONTACT_EMAIL } from "@/lib/siteContact";

import "./businessWelcome.css";

const SampleShift = lazyPanel(() => import("@/components/business/SampleShift"), "The demo did not load.", <p role="status">Opening the demo…</p>);

/** Each line is something the product does today. Looks, directions and plans are counts of each, never of separate people. */
const HELP: readonly { title: string; text: string }[] = [
  {
    title: "People find you",
    text: "We show your pub to people looking for a cheap pint, a deal or a pub near them.",
  },
  {
    title: "Regulars come back",
    text: "They show a code at your bar on each visit. You choose the reward, such as a free snack after 5 visits.",
  },
  {
    title: "You see if it’s working",
    text: "See how often people looked at your pub, asked for directions, added you to a plan and visited. Compare this week with last week.",
  },
  {
    title: "Groups ask for a table",
    text: "Turn on requests when you have room. Groups of 6 to 20 can ask. You choose which to confirm.",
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
    monthly: 9,
    note: "Your first month is free. We ask before we charge you.",
    gets: [
      "Everything in Free",
      "Tabs for each table",
      "Stock counts for every line you keep",
      "What to order from each supplier, with the message written",
      "Access for your bartenders and managers",
      "What each drink costs you, and your profit on it",
      "The middle price nearby for the drinks you sell",
      "Rewards for your regulars",
      "How many plans include your pub, and how many visits you confirmed",
      `How many guests visited in both of the last two full weeks (minimum ${RETURNING_GUESTS_MIN})`,
      "Table requests from groups",
    ],
  },
  {
    name: "Max",
    monthly: 19,
    note: "Coming later.",
    gets: ["Everything in Pro", "All your pubs added up"],
  },
];

const STEPS = [
  "Find your pub or bar.",
  "Show us you run it with a work email, phone number or paperwork.",
  "We check, then your page opens.",
] as const;

/** Heights of the two crops, in CSS pixels. */
const WIDE = 594;
const PHONE = 554;

const THEMES = ["light", "dark"] as const;

/** What a pub gets, what it costs and how it gets in. Everybody who is not signed in at /business meets this. */
export default function BusinessWelcome({ signUp }: { signUp: Route }) {
  const [demo, setDemo] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (demo) returning.current = true;
    else if (returning.current) trigger.current?.focus();
  }, [demo]);
  if (demo) return (
    <>
      <button className="businessLink" type="button" onClick={() => setDemo(false)}>Leave demo</button>
      <SampleShift signUp={signUp} />
    </>
  );
  return (
    <>
      <div className="businessWelcome">
        <SignInScene />
        <Screen
          as="div"
          title="Get more people into your pub"
          lede="Keep tabs, count stock and see what to order too."
        >
          <div className="businessWelcomeAction">
            <Button asChild size="large" shape="pill" data-primary-action="">
              <Link<string> href={signUp}>Set up your pub</Link>
            </Button>
            <button ref={trigger} className="businessLink" type="button" onClick={() => setDemo(true)}>Try a shift</button>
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
          <AskForCall />
        </section>
      </div>
    </>
  );
}
