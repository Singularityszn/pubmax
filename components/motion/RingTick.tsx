import "./motion.css";

/** A turning ring while something saves. When it is done the ring closes and draws its own tick. */
export default function RingTick({ done, size = 18 }: { done: boolean; size?: number }) {
  return (
    <svg className="ringTick" data-done={done ? "" : undefined} width={size} height={size} viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" pathLength="100" />
      {done ? <path d="m7.5 12.4 3 3 6-6.4" pathLength="100" /> : null}
    </svg>
  );
}
