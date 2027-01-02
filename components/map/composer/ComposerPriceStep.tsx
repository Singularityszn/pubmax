import { useEffect, useId, useRef, type RefObject } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { Minus, Plus } from "lucide-react";

import { useVisiblePriceEntry } from "@/components/map/useVisiblePriceEntry";
import { hasPositivePrice } from "@/lib/pintDropReceipt";
import { trackEvent } from "@/lib/analytics";
import { currencyForVenueId, currencySymbol } from "@/lib/formatGbp";
import MeasureChips from "@/components/map/composer/MeasureChips";
import { takeLogIntentReveal } from "@/lib/logIntentReveal";
import { formatPriceChipGbp, stepPrice } from "@/lib/spill";
import type { PintDropsState } from "@/components/map/usePintDrops";

type ComposerPriceStepProps = {
  venueId: string;
  dropForm: PintDropsState["dropForm"];
  setDropForm: PintDropsState["setDropForm"];
  beerReport: boolean;
  priceQuickAdds: number[];
  lastKnownPrice: number | null;
  priceInputRef?: RefObject<HTMLInputElement | null>;
};

// ── The price step (price-first door) ───────────────────────────────────────
// The FIRST thing the composer shows: what the pint cost, then WHAT MEASURE,
// then the drink. The venue is already chosen by the sheet, so a price is
// enterable in one tap on a chip. Everything else in the composer is optional
// and lives behind the extras disclosure in PintDropComposer.
//
// The measure row is battle-test D04, and it sits ABOVE the drink field on
// purpose: asking the closed question before the free one is what keeps a half
// out of the pint lane. lib/drinkMeasure.ts owns both the set and the words.
export function ComposerPriceStep({
  venueId,
  dropForm,
  setDropForm,
  beerReport,
  priceQuickAdds,
  lastKnownPrice,
  priceInputRef,
}: ComposerPriceStepProps) {
  const priceInputId = useId();
  const drinkInputId = useId();
  const selectedVenue = useRef<string | null>(null);
  function enterPrice(price: string) {
    if (selectedVenue.current !== venueId && hasPositivePrice(price)) {
      selectedVenue.current = venueId;
      trackEvent("pint_drop_price_selected");
    }
    setDropForm({ ...dropForm, price });
  }
  /** "£5,20" is a price people type. The checks and the server read 5.20. */
  const typedPrice = (text: string) => text.trimStart().replace(currencySymbol(currencyForVenueId(venueId)), "").replace(",", ".");
  const stepRef = useVisiblePriceEntry(venueId, true, () => trackEvent("pint_drop_price_opened"));

  // `?log=1` asks for this step before the composer exists, and the step
  // answers when it enters layout, even if it mounted behind the skeleton.
  useEffect(() => {
    const step = stepRef.current;
    if (!step) return;
    if (step.getClientRects().length > 0) {
      takeLogIntentReveal(step);
      return;
    }
    // The venue skeleton can keep a mounted composer out of layout. A shell
    // or jsdom without ResizeObserver keeps the request for a later mount.
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (step.getClientRects().length === 0) return;
      takeLogIntentReveal(step);
      observer.disconnect();
    });
    observer.observe(step);
    return () => observer.disconnect();
  }, [stepRef]);

  return (
    <div ref={stepRef} className="spillPriceStep" data-testid="spill-price-step">
      <div className="priceField">
        <label className="priceFieldLabel" htmlFor={priceInputId}>
          What did you pay?
        </label>
        <div className="priceStepper">
          <button
            type="button"
            className="priceStepBtn"
            aria-label="Decrease price by 10 pence"
            onClick={() => enterPrice(stepPrice(dropForm.price, -1))}
          >
            <Minus size={ICON_SIZE.control} />
          </button>
          <input
            ref={priceInputRef}
            id={priceInputId}
            value={dropForm.price}
            onChange={(event) => enterPrice(typedPrice(event.target.value))}
            placeholder="£"
            inputMode="decimal"
          />
          <button
            type="button"
            className="priceStepBtn"
            aria-label="Increase price by 10 pence"
            onClick={() => enterPrice(stepPrice(dropForm.price, 1))}
          >
            <Plus size={ICON_SIZE.control} />
          </button>
        </div>
        {!beerReport && (
          <div className="priceQuickAdds" role="group" aria-label="Quick-add price">
            {priceQuickAdds.map((price) => {
              const label = formatPriceChipGbp(price);
              const selected = dropForm.price === label;
              const isLastKnown =
                typeof lastKnownPrice === "number" && formatPriceChipGbp(lastKnownPrice) === label;
              return (
                <button
                  key={price}
                  type="button"
                  className={[
                    "priceChip stampChip",
                    selected ? "selected" : "",
                    // A tagged chip carries a word beside its figure, so the
                    // ladder gives it two columns (spillComposer.css).
                    isLastKnown ? "priceChip--tagged" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => enterPrice(label)}
                  title={isLastKnown ? "This pub's price" : undefined}
                  aria-pressed={selected}
                >
                  £{label}
                  {isLastKnown ? <span className="priceChipTag">last</span> : null}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <MeasureChips
        beerFirst={beerReport}
        measure={dropForm.measure}
        measureLabel={dropForm.measureLabel}
        onChange={(next) => setDropForm({ ...dropForm, ...next })}
      />

      <label className="spillTextField" htmlFor={drinkInputId}>
        <span className="spillFieldLabel">Drink</span>
        <input
          id={drinkInputId}
          value={dropForm.drink}
          onChange={(event) => setDropForm({ ...dropForm, drink: event.target.value })}
          placeholder="Lager, stout, guest ale"
        />
      </label>
    </div>
  );
}
