export default function PlanArch({ letter }: { letter: string }) {
  return (
    <span className="tonightPlanArt" aria-hidden="true">
      <svg viewBox="0 0 64 64" focusable="false">
        <path d="M12 54V30a20 20 0 0 1 40 0v24" />
        <path d="M20 54V31a12 12 0 0 1 24 0v23" />
        <text x="32" y="44" textAnchor="middle">{letter}</text>
      </svg>
    </span>
  );
}
