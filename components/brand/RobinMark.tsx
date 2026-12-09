/** The PUBMAXX robin, for an empty list. Decorative. Its outline takes the text colour, so it holds in the night theme. */
export default function RobinMark({ size = 64, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 120 120" width={size} height={size} aria-hidden="true" focusable="false">
      <g stroke="currentColor" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round">
        <path d="M28 74 5 63l7 23z" fill="#5a3b26" />
        <path d="M51 99l-3 13h-6M68 99l3 13h6" fill="none" />
        <ellipse cx="60" cy="70" rx="36" ry="31" fill="#9a6a45" />
        <path d="M72 45c20 3 27 23 20 41-5 12-18 16-30 14 10-12 13-35 10-55z" fill="#ff5a5f" />
        <path d="M33 64c10-8 25-4 27 9-5 12-21 14-30 6z" fill="#5a3b26" />
        <path d="M93 55l15 5-15 6z" fill="#f2a71b" />
      </g>
      <circle cx="80" cy="52" r="4.5" fill="#17171a" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="81.6" cy="50.4" r="1.5" fill="#fff" />
      <ellipse cx="86" cy="63" rx="4" ry="2.4" fill="#ff8f93" opacity=".8" />
    </svg>
  );
}
