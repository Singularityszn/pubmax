import type { Route } from "next";
import Link from "next/link";

import SignInScene from "@/components/auth/SignInScene";
import { Button } from "@/components/ui/button";
import Screen from "@/components/ui/screen";
import { HELLO_MAILTO } from "@/lib/siteContact";

const GET = [
  ["Table requests", "Groups ask you for a table. Say yes or no in one tap."],
  ["Your numbers", "How many people looked you up, asked the way, planned a night with you and came. Each week sits next to the last."],
  ["Your regulars", "Guests show a code at your bar and you confirm the visit. After a few visits you give them a snack or a drink."],
] as const;

const STEPS = [
  "Find your pub.",
  "Show us you run it, by email, phone or paperwork.",
  "We check. Your page opens when we say yes.",
] as const;

/** Heights of the two crops, in CSS pixels. */
const WIDE = 594;
const PHONE = 554;

const THEMES = ["light", "dark"] as const;

/** What a pub gets, how it gets in and who pays. Everybody who is not signed in at /business meets this. */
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
      <section className="businessGet" aria-labelledby="business-get">
        <h2 id="business-get">What you get</h2>
        <dl>
          {GET.map(([name, words]) => <div key={name}><dt>{name}</dt><dd>{words}</dd></div>)}
        </dl>
      </section>
      <div className="businessTerms">
        <section aria-labelledby="business-start">
          <h2 id="business-start">How to start</h2>
          <ol>{STEPS.map((step) => <li key={step}>{step}</li>)}</ol>
        </section>
        <section aria-labelledby="business-cost">
          <h2 id="business-cost">What it costs</h2>
          <p>Pubs pay a monthly subscription. We tell you the price before you pay anything.</p>
          <p>Drinkers never pay, and no pub can pay to rank higher.</p>
          <a className="businessLink" href={HELLO_MAILTO}>Ask us a question</a>
        </section>
      </div>
    </>
  );
}
