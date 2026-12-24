"use client";

import { useRef } from "react";
import { MapPinned } from "lucide-react";

import PixelMascot from "@/components/brand/PixelMascot";
import VenueImage from "@/components/media/VenueImage";
import { useVisibleVenuePhoto } from "@/components/media/useVisibleVenuePhoto";
import PalPortrait from "@/components/pal/PalPortrait";
import { PubSignFallbackSlot } from "@/components/wild/PubSignSlot";
import type { FIRST_RUN_COMPANIONS } from "@/lib/firstRunTour";
import { formatGbp } from "@/lib/formatGbp";
import type { NearMeCard } from "@/lib/nearMeAnswer";
import type { BUDGET_CHOICES, OnboardingStep } from "@/lib/onboardingFlow";
import type { PubPalAppearance } from "@/lib/pubPal";

function FirstPubPhoto({ pub }: { pub: NearMeCard }) {
  const frame = useRef<HTMLDivElement>(null);
  const url = useVisibleVenuePhoto(frame, pub.id);
  return (
    <div className="firstRunPubPhoto" ref={frame}>
      <VenueImage sources={url ? [{ url, provenance: "chain" }] : []}
        venueName={pub.name} venueArea={pub.borough} alt={pub.name} fill frame="cover"
        fit="cover" sizes="100vw" maxWidth={640}
        unavailableFallback={
          <PubSignFallbackSlot name={pub.name} area={pub.borough}><MapPinned aria-hidden="true" /></PubSignFallbackSlot>
        } />
    </div>
  );
}

/** The picture beside the answer, the budget and the Pal. */
export default function StepVisual({ step, phone, best, appearance, companion, budget }: {
  step: OnboardingStep;
  phone: boolean;
  best: NearMeCard | null;
  appearance: PubPalAppearance;
  companion: (typeof FIRST_RUN_COMPANIONS)[number] | null;
  budget: (typeof BUDGET_CHOICES)[number] | null;
}) {
  return phone && step === "result" && best ? <FirstPubPhoto pub={best} /> : step === "companion" ? (
      <div className="firstRunCompanionHero">
        <PalPortrait
          appearance={appearance}
          name={companion?.label ?? "Companion preview"}
          state="noticing"
        />
        <p aria-live="polite">
          {companion
            ? `${companion.label} will be in your corner for the first night.`
            : "Pick the Pal you want in your corner for the first night."}
        </p>
      </div>
    ) : step === "budget" ? (
      <div className="firstRunFigureHero">
        <PixelMascot pose="hello" size={64} onInk />
        <p className="firstRunFigure" aria-hidden="true" key={budget?.id}>
          {budget ? (budget.ceiling ? `£${budget.ceiling}` : "Any") : "£?"}
        </p>
        <p>{budget
          ? budget.ceiling ? `A pint at ${budget.label.toLowerCase()}.` : "All listed pint prices."
          : "Choose how much you’d pay for a pint."}</p>
      </div>
    ) : step === "result" && best ? (
      <div className="firstRunFigureHero">
        <p className="firstRunFigure" aria-hidden="true">
          {formatGbp(best.cheapestPrice)}
        </p>
        <p>{best.name}</p>
      </div>
    ) : null;
}

export function stepVisualLabel(step: OnboardingStep): string {
  switch (step) {
    case "companion":
      return "Companion preview";
    case "budget":
      return "Your pint budget";
    case "result":
      return "Your cheapest pint";
    default:
      return "London preview";
  }
}
