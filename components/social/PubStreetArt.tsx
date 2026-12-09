import "./pubStreetArt.css";

const FRONTS = [
  { x: 18, name: "PUB", tone: "coral", dy: 0 },
  { x: 124, name: "INN", tone: "green", dy: 12 },
  { x: 230, name: "BAR", tone: "gold", dy: 4 },
] as const;

const STOPS = [[30, 206], [178, 200], [322, 202]] as const;

/** The flat robin with a pint, drawn in a 120 by 120 box. */
function RobinFigure() {
  return (
    <g className="artInk">
      <g strokeWidth="4">
        <path d="M28 74 5 63l7 23z" className="artBrown" />
        <path d="M51 99l-3 13h-6M68 99l3 13h6" fill="none" />
        <ellipse cx="60" cy="70" rx="36" ry="31" className="artBody" />
        <path d="M72 45c20 3 27 23 20 41-5 12-18 16-30 14 10-12 13-35 10-55z" className="artCoral" />
        <path d="M33 64c10-8 25-4 27 9-5 12-21 14-30 6z" className="artBrown" />
        <path d="M93 55l15 5-15 6z" className="artGold" />
      </g>
      <circle cx="80" cy="52" r="4.5" className="artEye" stroke="none" />
      <circle cx="81.6" cy="50.4" r="1.5" className="artShine" stroke="none" />
      <path d="M98 76h17l-2.5 27h-12z" className="artGold" />
      <path d="M97 70h19v7H97z" className="artFoam" />
    </g>
  );
}

/** The robin alone, for an empty list. Decoration only. */
export function PubRobin() {
  return (
    <svg className="pubStreetArt pubRobin" viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <RobinFigure />
    </svg>
  );
}

/** Three pub fronts on a street, a route through them and the robin. Decoration only. */
export default function PubStreetArt({ className }: { className?: string }) {
  return (
    <svg className={["pubStreetArt", className].filter(Boolean).join(" ")} viewBox="0 0 340 236" aria-hidden="true" focusable="false">
      <rect width="340" height="236" className="artSky" />
      <circle cx="292" cy="42" r="17" className="artMoon artInk" />
      <g className="artStars">
        <circle cx="40" cy="34" r="2" />
        <circle cx="120" cy="22" r="2" />
        <circle cx="214" cy="44" r="2" />
      </g>
      {FRONTS.map(({ x, name, tone, dy }) => (
        <g key={name}>
          <g className="artInk">
            <rect x={x} y={92 + dy} width="90" height={86 - dy} className={`artFront artFront--${tone}`} />
            <rect x={x - 5} y={80 + dy} width="100" height="16" rx="3" className="artSign" />
            <rect x={x + 10} y={112 + dy} width="28" height="24" className="artWindow" />
            <path d={`M${x + 24} ${112 + dy}v24M${x + 10} ${124 + dy}h28`} fill="none" />
            <rect x={x + 52} y="136" width="24" height="42" className="artDoor" />
          </g>
          <text x={x + 45} y={92 + dy} textAnchor="middle" className="artSignText">{name}</text>
        </g>
      ))}
      <path d="M0 178h340" className="artInk" />
      <path d="M30 206c60 18 120-12 190 2s90 6 104-6" className="artRoute" />
      {STOPS.map(([x, y], index) => (
        <g key={x}>
          <circle cx={x} cy={y} r="11" className="artStop artInk" />
          <text x={x} y={y + 4} textAnchor="middle" className="artStopText">{index + 1}</text>
        </g>
      ))}
      <g className="artBob">
        <g transform="translate(96 150) scale(.62)">
          <RobinFigure />
        </g>
      </g>
    </svg>
  );
}
