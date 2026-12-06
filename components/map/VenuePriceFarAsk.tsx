import { useEffect, useRef, type RefObject } from "react";

import { Button } from "@/components/ui/button";
import { formatPrice } from "@/lib/venues";

type VenuePriceFarAskProps = {
  lastPriceGbp: number;
  priceGbp: number;
  priceInput: RefObject<HTMLInputElement | null>;
  onConfirm: () => void;
  onFix: () => void;
};

/** Fix it takes focus, so a second Enter never logs the far price by accident. */
export default function VenuePriceFarAsk({ lastPriceGbp, priceGbp, priceInput, onConfirm, onFix }: VenuePriceFarAskProps) {
  const fixRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    fixRef.current?.focus({ preventScroll: true });
  }, []);
  function fixIt() {
    onFix();
    priceInput.current?.focus();
    priceInput.current?.select();
  }
  return (
    <div className="vpsubFar" role="alert">
      <p>
        Last price here was <b>{formatPrice(lastPriceGbp)}</b>. Is <b>{formatPrice(priceGbp)}</b> right?
      </p>
      <div className="vpsubFarActions">
        <Button type="button" onClick={onConfirm}>Yes, log it</Button>
        <Button ref={fixRef} type="button" variant="secondary" onClick={fixIt}>Fix it</Button>
      </div>
    </div>
  );
}
