import type { ReactNode } from "react";

import "./motion.css";

/** Two icons in one place. The one that leaves blurs into the one that arrives. `still` swaps at once. */
export default function IconSwap({ swapped, from, to, still = false }: {
  swapped: boolean;
  from: ReactNode;
  to: ReactNode;
  still?: boolean;
}) {
  return (
    <span className="iconSwap" data-swapped={swapped ? "" : undefined} data-still={still ? "" : undefined} aria-hidden="true">
      <span>{from}</span>
      <span>{to}</span>
    </span>
  );
}
