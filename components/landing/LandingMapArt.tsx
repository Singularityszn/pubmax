const PINS = [
  [46, 50], [112, 96], [150, 34], [206, 74], [256, 108], [292, 42], [326, 98],
] as const;

/** A drawn London map with pint pins. It names no pub and shows no price. */
export default function LandingMapArt() {
  return (
    <svg className="lpMapArt" viewBox="0 0 358 168" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <rect width="358" height="168" className="lpMapGround" />
      <path d="M204-6h70l12 34-40 18-50-12zM-6 104l52-8 18 30-22 48H-6z" className="lpMapPark" />
      <g className="lpMapRoad">
        <path d="M-6 74c70-18 150-10 226-26s110-14 144-8M84-6c6 50-4 96 12 180M178-6c-10 46 12 82 6 126M262-6c4 50 22 74 14 116M184 72c50 14 110 4 180 20" />
        <path d="M-6 28 84 44l94-22M132 50l8 68M222 48l12 74M312 38l-4 60M20 70l14 104" className="lpMapLane" />
      </g>
      <path d="M-6 146c48 14 74-22 120-20s44 34 92 30 34-44 78-42 50 26 80 16" className="lpMapRiver" />
      <path d="M96 118l4 24M184 144l2 24M286 106l2 22" className="lpMapBridge" />
      {PINS.map(([x, y]) => (
        <g key={x} transform={`translate(${x} ${y})`}>
          <path d="M0 16C-9 7-14 1-14-6a14 14 0 0 1 28 0c0 7-5 13-14 22z" className="lpMapPin" />
          <path d="M-5.5-12h11L4 1h-8z" className="lpMapPint" />
          <path d="M-6-13.5H6V-9H-6z" className="lpMapFoam" />
        </g>
      ))}
    </svg>
  );
}
