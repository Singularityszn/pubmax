import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { formatPrice } from "@/lib/venues";
import "./venuePriceFarAsk.css";

type VenuePriceFarAskProps = {
  lastPriceGbp: number;
  priceGbp: number;
  onConfirm: () => void;
  onFix: () => void;
};

/** Fix it takes focus, so a second Enter never logs the far price by accident. */
export default function VenuePriceFarAsk({ lastPriceGbp, priceGbp, onConfirm, onFix }: VenuePriceFarAskProps) {
  const fixRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    fixRef.current?.focus();
  }, []);
  return (
    <div className="vpsubFar" role="alert">
      <p>
        Last price here was <b>{formatPrice(lastPriceGbp)}</b>. Is <b>{formatPrice(priceGbp)}</b> right?
      </p>
      <div className="vpsubFarActions">
        <Button type="button" variant="secondary" onClick={onConfirm}>Yes, log it</Button>
        <Button ref={fixRef} type="button" variant="ghost" onClick={onFix}>Fix it</Button>
      </div>
    </div>
  );
}

/** Puts the reader back in the price field with the figure selected. */
export function refocusPrice(input: HTMLInputElement | null) {
  input?.focus();
  input?.select();
}
