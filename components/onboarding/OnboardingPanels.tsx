"use client";

// The question and answer panels of the first-run journey (lib/onboardingFlow.ts
// names the steps and the copy). Each panel is one question with its reason.
// The one painted primary, the shape docs/design/LAUNCH_SCREENS.md asks of a
// screen, sits in FirstRunOnboarding's pinned action bar. State lives there too;
// these only paint and report taps.

import type { Route } from "next";
import Link from "next/link";
import { Check, ShieldCheck } from "lucide-react";

import PixelMascot from "@/components/brand/PixelMascot";
import { PintPriceBadge } from "@/components/PriceBadge";
import { PubPalMascot } from "@/components/pal/PubPalMascot";
import { rememberFirstRunJoin } from "@/lib/firstRunJoin";
import { FIRST_RUN_COMPANIONS, type FirstRunCompanion } from "@/lib/firstRunTour";

import {
  BUDGET_CHOICES,
  BUDGET_QUESTION,
  type BudgetChoiceId,
  type OnboardingResult,
} from "@/lib/onboardingFlow";
import { formatGbp } from "@/lib/formatGbp";
import type { NearMeCard } from "@/lib/nearMeAnswer";

function PrivacyLine({ children }: { children: string }) {
  return (
    <p className="firstRunPrivacy">
      <ShieldCheck size={16} aria-hidden="true" />
      {children}
    </p>
  );
}

export function BudgetPanel({
  budget,
  onChoose,
}: {
  budget: BudgetChoiceId | null;
  onChoose: (id: BudgetChoiceId) => void;
}) {
  return (
    <>
      <p className="firstRunEyebrow">Your pint</p>
      <h1 className="firstRunQuestion">{BUDGET_QUESTION.title}</h1>
      <p className="firstRunLead">{BUDGET_QUESTION.why}</p>

      <div className="firstRunChoiceGrid" role="group" aria-label="What a fair pint costs">
        {BUDGET_CHOICES.map((choice) => {
          const selected = budget === choice.id;
          return (
            <button
              key={choice.id}
              type="button"
              className={`firstRunChoice pressable${selected ? " isSelected" : ""}`}
              aria-pressed={selected}
              onClick={() => onChoose(choice.id)}
            >
              <span>{choice.label}</span>
              {selected ? <Check size={16} aria-hidden="true" /> : null}
            </button>
          );
        })}
      </div>

      <PrivacyLine>{BUDGET_QUESTION.privacy}</PrivacyLine>
    </>
  );
}

function walkLabel(card: NearMeCard): string | null {
  return typeof card.walkMinutes === "number" ? `${card.walkMinutes} min walk` : null;
}

function budgetLine(result: OnboardingResult, budgetLabel: string | null): string | null {
  if (result.withinBudget === null || !budgetLabel) return null;
  const walk = `within a ${result.walkMinutes} minute walk`;
  const limit = budgetLabel.toLowerCase();
  if (result.withinBudget === 0) return `No pubs ${walk} come in at ${limit}.`;
  return result.withinBudget === 1
    ? `1 pub ${walk} comes in at ${limit}.`
    : `${result.withinBudget} pubs ${walk} come in at ${limit}.`;
}

export function ResultPanel({
  status,
  result,
  areaLabel,
  budgetLabel,
  onChangeBudget,
  onChangeArea,
  onChoosePal,
  onExtendWalk,
  joinHref,
  keepError,
}: {
  status: "loading" | "ready" | "empty" | "unavailable";
  result: OnboardingResult | null;
  /** "near you" for a located read, or the patch the reader picked. */
  areaLabel: string;
  budgetLabel: string | null;
  onChangeBudget: () => void;
  onChangeArea: () => void;
  onChoosePal: () => void;
  onExtendWalk: () => void;
  /** Null for a signed-in reader. */
  joinHref: Route | null;
  keepError: string;
}) {
  if (status === "loading") {
    return (
      <>
        <p className="firstRunEyebrow">
          <PixelMascot pose="tunes" motion="nod" flush className="firstRunWaitMascot" />
          Your answer
        </p>
        <h1 className="firstRunQuestion">Working out your nearest pints.</h1>
        <p className="firstRunLead">Loading prices {areaLabel}.</p>
      </>
    );
  }

  // A read we could not run says so. It never claims the area has no prices.
  if (status === "unavailable") {
    return (
      <>
        <p className="firstRunEyebrow">Your answer</p>
        <h1 className="firstRunQuestion">We couldn&rsquo;t load prices just now.</h1>
        <p className="firstRunLead">Check your connection and try again.</p>
        <div className="firstRunQuietRow">
          <button type="button" className="firstRunQuiet pressable" onClick={onChangeArea}>
            Change area
          </button>
        </div>
      </>
    );
  }

  const best = result?.best ?? null;
  if (status === "empty" || !best) {
    return (
      <>
        <p className="firstRunEyebrow">Your answer</p>
        <h1 className="firstRunQuestion">No listed prices {areaLabel} yet.</h1>
        <p className="firstRunLead">Choose another London area and we&rsquo;ll look there.</p>
      </>
    );
  }

  const walk = walkLabel(best);
  const budgetNote = budgetLine(result!, budgetLabel);
  return (
    <>
      <p className="firstRunEyebrow">
        {result!.widened ? "Nearest priced pubs" : "Cheapest listed"} {areaLabel}
      </p>
      <h1 className="firstRunQuestion">
        {formatGbp(best.cheapestPrice)} at {best.name}.
      </h1>
      <p className="firstRunLead">
        {[best.borough, walk].filter(Boolean).join(", ")}.
        {budgetNote ? ` ${budgetNote}` : ""}
      </p>

      {result!.others.length > 0 ? (
        <ul className="firstRunPintList" aria-label="Next cheapest nearby">
          {result!.others.map((card) => (
            <li key={card.id}>
              <strong>{card.name}</strong>
              <span>{[card.borough, walkLabel(card)].filter(Boolean).join(", ")}</span>

              <PintPriceBadge priceGbp={card.cheapestPrice} venueId={card.id} place={card} />
            </li>
          ))}
        </ul>
      ) : null}

      <div className="firstRunQuietRow">
        <button type="button" className="firstRunQuiet pressable" onClick={onExtendWalk}>Make a walking plan</button>
        <button type="button" className="firstRunQuiet pressable" onClick={onChoosePal}>Choose a Pub Pal</button>
      </div>
      {keepError ? <p role="alert">{keepError}</p> : null}

      <div className="firstRunQuietRow">
        <button type="button" className="firstRunQuiet pressable" onClick={onChangeBudget}>
          {budgetLabel ? "Change budget" : "Set a budget"}
        </button>
        <button type="button" className="firstRunQuiet pressable" onClick={onChangeArea}>
          Change area
        </button>
      </div>
      {joinHref ? (
        <p className="firstRunJoin">
          Want to keep this for next time? <Link<string> href={joinHref} prefetch={false} onClick={rememberFirstRunJoin}>Join free</Link>
        </p>
      ) : null}
    </>
  );
}

export function CompanionPanel({ companion, phone, onChoose }: {
  companion: FirstRunCompanion;
  phone: boolean;
  onChoose: (id: FirstRunCompanion) => void;
}) {
  return (
    <>
      <p className="firstRunEyebrow">Your companion</p>
      <h1>Pick your Pub Pal.</h1>
      <p className="firstRunLead">
        {phone ? "Same prices and routes, different personalities." : "Every Pal reads the same real prices and routes. Pick the one you want in your corner tonight."}
      </p>

      <div className="firstRunCompanionGrid" role="group" aria-label="Choose your Pub Pal">
        {FIRST_RUN_COMPANIONS.map((choice) => {
          const selected = companion === choice.id;
          return (
            <button
              key={choice.id}
              type="button"
              className={`firstRunCompanionChoice pressable${selected ? " isSelected" : ""}`}
              aria-pressed={selected}
              onClick={() => onChoose(choice.id)}
            >
              {phone ? <PubPalMascot species={choice.id} size={36} lazy decorative /> : null}
              <span>{choice.label}</span>
              <small>{choice.note}</small>
              {selected ? <Check size={16} aria-hidden="true" /> : null}
            </button>
          );
        })}
      </div>

      <p className="firstRunPrivacy">
        <ShieldCheck size={16} aria-hidden="true" />
        You can name, tweak, or skip your Pal later.
      </p>

      <p className="firstRunPermissionNote">
        We won&rsquo;t ask about notifications until your first night&rsquo;s sorted.
      </p>
    </>
  );
}
