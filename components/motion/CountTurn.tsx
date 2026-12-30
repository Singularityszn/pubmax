"use client";

import { useState, type CSSProperties } from "react";

import "./motion.css";

/** A count that slides up when it rises and down when it falls. The new number is readable at once. */
export default function CountTurn({ value }: { value: number }) {
  const [shown, setShown] = useState({ value, from: "0" });
  if (shown.value !== value) setShown({ value, from: value > shown.value ? "35%" : "-35%" });
  return <span key={value} className="countTurn" style={{ "--count-from": shown.from } as CSSProperties}>{value}</span>;
}
