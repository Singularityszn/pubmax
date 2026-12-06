import { useRef, useState, type FormEvent } from "react";

import { refocusPrice } from "@/components/map/VenuePriceFarAsk";
import { isFarFromLastPrice, lastPriceHere, validateCommunityPrice } from "@/lib/communityPrice";
import type { DrinkMeasure } from "@/lib/drinkMeasure";

/** The composer's far-price ask: a pint far from the last one here is asked about once before it posts. */
export function useFarPriceAsk(input: {
  venueId: string;
  price: string;
  measure: DrinkMeasure;
  latestGbp: number | null;
  recordedPintGbp: number | null;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const priceInputRef = useRef<HTMLInputElement>(null);
  const [askedFor, setAskedFor] = useState<string | null>(null);
  const confirmedFor = useRef<string | null>(null);
  const typed = validateCommunityPrice({ venueId: input.venueId, drinkCategory: "beer", priceGbp: input.price });
  const priceGbp = typed.ok ? typed.value.priceGbp : null;
  const lastPriceGbp = lastPriceHere({
    latestGbp: input.latestGbp ?? undefined,
    recordedPintGbp: input.recordedPintGbp,
    recordedIsEstimate: false,
    category: "beer",
    measure: input.measure,
  });
  const ask = askedFor === input.price && priceGbp !== null && lastPriceGbp !== null
    ? {
        lastPriceGbp,
        priceGbp,
        onConfirm: () => {
          confirmedFor.current = input.price;
          formRef.current?.requestSubmit();
        },
        onFix: () => {
          setAskedFor(null);
          refocusPrice(priceInputRef.current);
        },
      }
    : null;

  /** True when the submit is held for the ask. */
  function holdsSubmit(event: FormEvent): boolean {
    const confirmed = confirmedFor.current === input.price;
    confirmedFor.current = null;
    if (!confirmed && priceGbp !== null && isFarFromLastPrice(priceGbp, lastPriceGbp)) {
      event.preventDefault();
      setAskedFor(input.price);
      return true;
    }
    setAskedFor(null);
    return false;
  }

  return { formRef, priceInputRef, ask, holdsSubmit };
}
