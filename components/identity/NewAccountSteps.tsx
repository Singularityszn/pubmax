"use client";

import { useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { Check } from "lucide-react";

import { PubPalMascot } from "@/components/pal/PubPalMascot";
import { Button } from "@/components/ui/button";
import { accountBoundFetch, type AccountAuthSnapshot } from "@/lib/accountBoundFetch";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { isValidBirthDate } from "@/lib/privateIdentity";
import { discardBody } from "@/lib/responseBody";
import "./newAccountSteps.css";

type Step = "name" | "birthday" | "done" | "tips";

const TIPS: readonly { title: string; body: string; art: ReactNode }[] = [
  {
    title: "Check the price",
    body: "Tap a pub to check the price.",
    art: (
      <div className="newAccountTipPrices" aria-hidden="true">
        <span className="is-cheap">£3.15</span>
        <span className="is-average">£5.20</span>
        <span className="is-expensive">£6.95</span>
      </div>
    ),
  },
  {
    title: "Log what you paid",
    body: "No price yet? Log what you paid. It helps the next person choose.",
    art: <div className="newAccountTipLog" aria-hidden="true"><span>+</span> £4.80</div>,
  },
  {
    title: "Ask Pal to plan the night",
    body: "Say where and when. Pal puts the pubs in order.",
    art: <PubPalMascot size={128} circular decorative className="newAccountTipPal" />,
  },
];

/** A two-digit day or month, or a four-digit year, as typed. */
function digits(value: string, max: number): string {
  return value.replace(/\D/g, "").slice(0, max);
}

/**
 * What a new account sees after it claims its handle: the name mates see, a
 * private birthday, a short "you're in" and three tips. Every step can be
 * skipped. All ages are welcome, so the birthday never blocks anything.
 */
export default function NewAccountSteps({
  dialogRef,
  auth,
  handle,
  onDone,
}: {
  dialogRef: RefObject<HTMLElement | null>;
  auth: AccountAuthSnapshot;
  handle: string;
  onDone: () => void;
}) {
  const [step, setStep] = useState<Step>("name");
  const [name, setName] = useState("");
  const [savedName, setSavedName] = useState("");
  const [day, setDay] = useState("");
  const [month, setMonth] = useState("");
  const [year, setYear] = useState("");
  const [birthdaySaved, setBirthdaySaved] = useState(false);
  const [tip, setTip] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(url: string, body: Record<string, string>, fallback: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const response = await accountBoundFetch(auth, url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (response.ok) {
        discardBody(response);
        return true;
      }
      const reply = await response.json().catch(() => ({}));
      setError(offlineOrMessage(errorMessageFrom(reply, fallback)));
      return false;
    } catch {
      setError(offlineOrMessage(fallback));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function go(next: Step): void {
    setError(null);
    setStep(next);
  }

  async function submitName(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    const path = `/api/profiles/${encodeURIComponent(handle)}`;
    if (await save(path, { displayName: trimmed }, "That name could not be saved.")) {
      setSavedName(trimmed);
      go("birthday");
    }
  }

  async function submitBirthday(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;
    if (!day || !month || year.length !== 4) {
      setError("Add your full date of birth.");
      return;
    }
    const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    if (!isValidBirthDate(iso)) {
      setError("That date does not look right.");
      return;
    }
    if (await save("/api/identity/onboarding", { dateOfBirth: iso }, "Your birthday could not be saved.")) {
      setBirthdaySaved(true);
      go("done");
    }
  }

  const errorLine = error ? <p className="newAccountError" role="alert">{error}</p> : null;

  return (
    <div className="accountOnboardingBackdrop" role="presentation">
      <section
        ref={dialogRef}
        className="newAccountSteps"
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby="new-account-step-title"
        data-new-account-step={step}
      >
        {step === "name" ? (
          <form className="newAccountStep" onSubmit={(event) => void submitName(event)}>
            <progress className="newAccountProgress" max={3} value={1} aria-label="Step 1 of 3" />
            <h2 id="new-account-step-title">What should we call you?</h2>
            <p>Your mates see this on crawls and rankings.</p>
            <input
              className="newAccountInput"
              aria-label="First name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="First name"
              autoComplete="given-name"
              enterKeyHint="next"
              maxLength={60}
            />
            {errorLine}
            <div className="newAccountActions">
              <Button type="submit" size="large" disabled={busy || !name.trim()}>Continue</Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => go("birthday")}>Skip</Button>
            </div>
          </form>
        ) : null}

        {step === "birthday" ? (
          <form className="newAccountStep" onSubmit={(event) => void submitBirthday(event)}>
            <progress className="newAccountProgress" max={3} value={2} aria-label="Step 2 of 3" />
            <h2 id="new-account-step-title">When&apos;s your birthday?</h2>
            <p>It stays private. Nobody else sees it.</p>
            <fieldset className="newAccountBirthday">
              <legend className="newAccountSrOnly">Date of birth</legend>
              <label>
                <span>Day</span>
                <input value={day} onChange={(event) => { setDay(digits(event.target.value, 2)); setError(null); }} placeholder="DD" inputMode="numeric" autoComplete="bday-day" />
              </label>
              <label>
                <span>Month</span>
                <input value={month} onChange={(event) => { setMonth(digits(event.target.value, 2)); setError(null); }} placeholder="MM" inputMode="numeric" autoComplete="bday-month" />
              </label>
              <label className="newAccountBirthdayYear">
                <span>Year</span>
                <input value={year} onChange={(event) => { setYear(digits(event.target.value, 4)); setError(null); }} placeholder="YYYY" inputMode="numeric" autoComplete="bday-year" />
              </label>
            </fieldset>
            {errorLine}
            <div className="newAccountActions">
              <Button type="submit" size="large" disabled={busy}>Continue</Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => go("done")}>Skip</Button>
            </div>
          </form>
        ) : null}

        {step === "done" ? (
          <div className="newAccountStep newAccountDone">
            <div className="newAccountBadge">
              <PubPalMascot size={160} circular decorative priority />
              <span className="newAccountBadgeCheck" aria-hidden="true"><Check size={ICON_SIZE.control} /></span>
            </div>
            <h2 id="new-account-step-title">{savedName ? `You're in, ${savedName}.` : "You're in."}</h2>
            <p>That&apos;s you sorted.</p>
            <ul className="newAccountChecks">
              <li><Check size={16} aria-hidden="true" /> @{handle} is yours</li>
              {savedName ? <li><Check size={16} aria-hidden="true" /> Your mates see {savedName}</li> : null}
              {birthdaySaved ? <li><Check size={16} aria-hidden="true" /> Birthday saved, private</li> : null}
            </ul>
            <div className="newAccountActions">
              <Button type="button" size="large" onClick={() => go("tips")}>Show me around</Button>
              <Button type="button" variant="ghost" onClick={onDone}>Skip</Button>
            </div>
          </div>
        ) : null}

        {step === "tips" ? (
          <div className="newAccountStep newAccountTips">
            <div className="newAccountTipsHead">
              <span className="newAccountTipCount">{`0${tip + 1} / 0${TIPS.length}`}</span>
              <Button type="button" variant="ghost" onClick={onDone}>Skip</Button>
            </div>
            <div className="newAccountTipArt">{TIPS[tip]!.art}</div>
            <h2 id="new-account-step-title">{TIPS[tip]!.title}</h2>
            <p>{TIPS[tip]!.body}</p>
            <div className="newAccountTipsFoot">
              <span className="newAccountDots" aria-hidden="true">
                {TIPS.map((item, index) => <i key={item.title} className={index === tip ? "is-on" : undefined} />)}
              </span>
              {tip < TIPS.length - 1 ? (
                <Button type="button" size="large" onClick={() => setTip(tip + 1)}>Next</Button>
              ) : (
                <Button type="button" size="large" onClick={onDone}>Let&apos;s go</Button>
              )}
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
