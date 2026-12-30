import type { ReactNode } from "react";

import "./motion.css";

/** Two icons in one place. The one that leaves blurs into the one that arrives. */
export default function IconSwap({ swapped, from, to }: { swapped: boolean; from: ReactNode; to: ReactNode }) {
  return (
    <span className="iconSwap" data-swapped={swapped ? "" : undefined} aria-hidden="true">
      <span>{from}</span>
      <span>{to}</span>
    </span>
  );
}
