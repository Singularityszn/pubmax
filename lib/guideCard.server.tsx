import "server-only";

import type { ResolvedChaosCard } from "@/lib/chaosCardParams";
import { CrossingMark, OG_CACHE_HEADERS, OG_SIZE } from "@/lib/ogBrand";
import { sharePicture } from "@/lib/sharePicture.server";

type GuideCard =
  | { kind: "crawl"; title: string; tag: string; stops: number }
  | { kind: "list"; title: string; venueLabel: string; followerLabel: string }
  | ({ kind: "chaos"; title: string } & ResolvedChaosCard);

const paper = "#12100c";
const cream = "#ece3d2";
const brass = "#d3a44a";
const serif = 'Georgia, "Times New Roman", serif';
const sans = 'Helvetica, "Helvetica Neue", Arial, sans-serif';
const row = { display: "flex", alignItems: "center", justifyContent: "space-between" };
const caption = { display: "flex", fontFamily: serif, fontStyle: "italic", color: cream, fontSize: 30 };
const address = { display: "flex", alignItems: "center", color: brass, fontSize: 26, fontWeight: 700 };

function trail(d: string, pins: [number, number][], radius: number) {
  return [
    <path key="trail" d={d} stroke={brass} strokeWidth="3" strokeDasharray="2 14"
      strokeLinecap="round" fill="none" opacity="0.9" />,
    ...pins.map(([x, y]) => <circle key={x} cx={x} cy={y} r={radius} fill={brass} />),
  ];
}

const editions = {
  crawl: {
    name: "A Crawl Story", river: "0.32", icon: <CrossingMark ink={paper} size={52} />,
    trail: trail(
      "M120 545 C 340 500, 470 588, 700 540 S 1010 470, 1120 512",
      [[230, 521], [700, 540], [1088, 509]], 7,
    ),
  },
  list: {
    name: "A Saved List", river: "0.25",
    icon: (
      <svg width="58" height="58" viewBox="0 0 58 58" fill="none">
        <path d="M13 12 H45 V46 H13 Z" stroke={paper} strokeWidth="3" fill="none" />
        <path d="M22 22 H39" stroke={paper} strokeWidth="3" strokeLinecap="round" />
        <path d="M22 29 H39" stroke={paper} strokeWidth="3" strokeLinecap="round" />
        <path d="M22 36 H33" stroke={paper} strokeWidth="3" strokeLinecap="round" />
      </svg>
    ),
    trail: trail(
      "M140 506 C 280 440, 410 552, 560 492 S 790 364, 1040 436",
      [[242, 468], [560, 492], [1004, 426]], 8,
    ),
  },
  chaos: {
    name: "Pub crawl", river: "0.2", trail: null,
    icon: (
      <svg width="52" height="52" viewBox="0 0 52 52" fill="none">
        <path d="M26 4 L46 16 V36 L26 48 L6 36 V16 Z" stroke={paper} strokeWidth="3" fill="none" />
        <circle cx="26" cy="26" r="5" fill={paper} />
        <circle cx="16" cy="18" r="3" fill={paper} />
        <circle cx="36" cy="34" r="3" fill={paper} />
      </svg>
    ),
  },
} as const;

const column = { display: "flex", flexDirection: "column" } as const;
const eyebrow = { display: "flex", color: brass, fontSize: 22, fontWeight: 700, letterSpacing: 6, textTransform: "uppercase" } as const;

function Headline(card: GuideCard) {
  if (card.kind === "chaos") {
    return (
      <div style={column}>
        <div style={{ ...eyebrow, marginBottom: 10 }}>{card.title}</div>
        <div style={{ display: "flex", alignItems: "baseline", fontFamily: serif }}>
          <div style={{ display: "flex", fontSize: 220, lineHeight: 1, fontWeight: 700 }}>{card.score}</div>
          <div style={{ display: "flex", fontSize: 44, marginLeft: 12, color: brass, fontWeight: 700 }}>/100</div>
        </div>
        <div style={{ ...caption, fontSize: 40, color: brass, marginTop: 8 }}>{card.grade}</div>
        <div style={{ display: "flex", fontFamily: serif, fontSize: 30, color: cream, marginTop: 18, maxWidth: 900 }}>{card.oneLiner}</div>
      </div>
    );
  }
  return (
    <div style={column}>
      <div style={{ ...eyebrow, marginBottom: 22 }}>{card.kind === "crawl" ? card.tag : "London pubs"}</div>
      <div style={{ display: "flex", fontFamily: serif, maxWidth: 980, fontSize: card.title.length > 34 ? 76 : 92, lineHeight: 1.02, fontWeight: 700 }}>
        {card.title}
      </div>
    </div>
  );
}

function Footer(card: GuideCard) {
  if (card.kind === "list") {
    return (
      <div style={row}>
        <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
          <div style={caption}>{card.venueLabel}</div>
          <div style={{ display: "flex", color: brass, fontSize: 26 }}>{card.followerLabel}</div>
        </div>
        <div style={address}>pubmaxxing.com</div>
      </div>
    );
  }
  const site = (
    <div style={{ ...address, letterSpacing: 1 }}>
      <div style={{ width: 46, height: 2, background: brass, marginRight: 18 }} />
      pubmaxxing.com
    </div>
  );
  if (card.kind === "chaos") return <div style={{ ...row, justifyContent: "flex-end" }}>{site}</div>;
  return (
    <div style={row}>
      <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
        {card.stops > 0 && <div style={caption}>{`${card.stops} stop${card.stops === 1 ? "" : "s"}`}</div>}
      </div>
      {site}
    </div>
  );
}

export function guideCard(card: GuideCard) {
  const edition = editions[card.kind];
  return sharePicture(
    <div style={{
      width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between",
      background: paper, color: cream, padding: 68, fontFamily: sans, position: "relative",
    }}>
      <div style={{
        position: "absolute", top: 28, left: 28, right: 28, bottom: 28,
        border: "2px solid rgba(211,164,74,0.42)", borderRadius: 6, display: "flex",
      }} />
      <svg width="1200" height="630" viewBox="0 0 1200 630" style={{ position: "absolute", top: 0, left: 0 }}>
        <path d="M-40 430 C 260 360, 360 520, 640 470 S 980 380, 1260 460"
          stroke="#3f5566" strokeWidth="26" fill="none" opacity={edition.river} strokeLinecap="round" />
        {edition.trail}
      </svg>
      <div style={{ ...row, width: "100%" }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <div style={{
            width: 76, height: 76, display: "flex", alignItems: "center", justifyContent: "center",
            borderRadius: 14, background: brass, marginRight: 26,
          }}>{edition.icon}</div>
          <div style={{ fontFamily: serif, fontSize: 42, fontWeight: 700, letterSpacing: 0.5 }}>PUBMAXX</div>
        </div>
        <div style={{ fontFamily: serif, fontStyle: "italic", color: brass, fontSize: 24, letterSpacing: 2 }}>{edition.name}</div>
      </div>
      <Headline {...card} />
      <Footer {...card} />
    </div>,
    { ...OG_SIZE, headers: OG_CACHE_HEADERS },
  );
}
