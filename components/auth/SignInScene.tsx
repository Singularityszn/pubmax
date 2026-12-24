import "./signInScene.css";

const PUBS = [
  { x: 18, lift: 0, name: "PUB", tone: "coral" },
  { x: 124, lift: 12, name: "INN", tone: "green" },
  { x: 230, lift: 4, name: "BAR", tone: "amber" },
] as const;

/** Three pubs on a street and the robin walking the crawl between them. */
export default function SignInScene() {
  return (
    <svg className="signInScene" viewBox="0 0 340 236" aria-hidden="true" focusable="false">
      <rect className="signInSceneSky" width="340" height="236" />
      <circle className="signInSceneMoon" cx="292" cy="42" r="17" />
      {([[40, 46], [132, 30], [210, 52]] as const).map(([cx, cy]) => (
        <circle key={cx} className="signInSceneStar" cx={cx} cy={cy} r="2.5" />
      ))}
      {PUBS.map(({ x, lift, name, tone }) => (
        <g key={name} className="signInScenePub">
          <rect className={`signInSceneWall signInSceneWall--${tone}`} x={x} y={92 + lift} width="90" height={86 - lift} />
          <rect className="signInSceneSign" x={x - 5} y={80 + lift} width="100" height="16" rx="3" />
          <rect className="signInSceneWindow" x={x + 10} y={112 + lift} width="28" height="24" />
          <path d={`M${x + 24} ${112 + lift}v24M${x + 10} ${124 + lift}h28`} fill="none" />
          <rect className="signInSceneDoor" x={x + 52} y="136" width="24" height="42" />
          <text className="signInSceneName" x={x + 45} y={92 + lift} textAnchor="middle">{name}</text>
        </g>
      ))}
      <path className="signInSceneStreet" d="M0 178h340" />
      <path className="signInSceneRoute" d="M38 206C70 214 98 200 128 204S186 218 210 204 270 196 302 206" />
      {([[30, 206, 1], [170, 200, 2], [312, 206, 3]] as const).map(([cx, cy, n]) => (
        <g key={n} className="signInSceneStop">
          <circle cx={cx} cy={cy} r="11" />
          <text x={cx} y={cy + 4} textAnchor="middle">{n}</text>
        </g>
      ))}
      <g className="signInSceneRobin" transform="translate(112 168)">
        <path className="signInSceneRobinTail" d="M2 18 L-12 12 L-4 28 Z" />
        <ellipse className="signInSceneRobinBody" cx="22" cy="22" rx="20" ry="18" />
        <ellipse className="signInSceneRobinBreast" cx="33" cy="24" rx="9" ry="13" />
        <path className="signInSceneRobinBeak" d="M40 14l10 3-10 3Z" />
        <circle className="signInSceneRobinEye" cx="34" cy="13" r="2.2" />
        <path className="signInSceneRobinLegs" d="M17 40v7M27 40v7" fill="none" />
      </g>
    </svg>
  );
}
