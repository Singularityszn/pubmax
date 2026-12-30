import type { Ref } from "react";

import RingTick from "@/components/motion/RingTick";
import { drinkLaneNoun } from "@/lib/drinkLanes";
import type { DrinkCategory } from "@/lib/drinks";
import { currencySymbol, type PriceCurrency } from "@/lib/formatGbp";

type Props = {
  category: DrinkCategory;
  venueName: string;
  value: string;
  onChange: (price: string) => void;
  currency?: PriceCurrency;
  inputRef?: Ref<HTMLInputElement>;
  errorId?: string;
  pending?: boolean;
  submit?: { log: () => void; disabled: boolean; checking: boolean; logging: boolean };
};

export default function VenuePriceField({ category, venueName, value, onChange, currency = "GBP", inputRef, errorId, pending, submit }: Props) {
  const symbol = currencySymbol(currency);
  const field = (
    <div className="vpsubField">
      {!/[£€]/.test(value) && <span className="vpsubCurrency" aria-hidden="true">{symbol}</span>}
      <input
        ref={inputRef}
        disabled={pending}
        className="vpsubInput"
        type="text"
        inputMode="decimal"
        enterKeyHint="done"
        autoComplete="off"
        placeholder={currency === "EUR" ? "5.20" : "4.20"}
        value={value}
        maxLength={16}
        aria-label={`Price of ${category === "alcohol-free" ? "an" : "a"} ${drinkLaneNoun(category)} at ${venueName}, in ${currency === "EUR" ? "euros" : "pounds"}`}
        aria-invalid={Boolean(errorId)}
        aria-describedby={errorId}
        onChange={(event) => {
          const text = event.target.value.trim();
          onChange(text.startsWith(symbol) ? text.slice(1).trimStart() : text);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && submit) {
            event.preventDefault();
            submit.log();
          }
        }}
      />
    </div>
  );
  if (!submit) return field;
  return (
    <div className="vpsubEntry">
      {field}
      <button type="button" className="vpsubLog" onClick={submit.log} disabled={submit.disabled || submit.checking || submit.logging}>
        {submit.checking || submit.logging ? <RingTick done={false} size={16} /> : null}
        {submit.checking ? "Checking..." : submit.logging ? "Logging…" : "Log it"}
      </button>
    </div>
  );
}
