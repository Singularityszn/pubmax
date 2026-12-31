import IntentLink from "@/components/nav/IntentLink";
import type { SocialPostsShellState } from "@/lib/socialShell";

const LANES = [
  { feed: "following", href: "/social", label: "Your circle" },
  { feed: "nearby", href: "/social?feed=nearby", label: "Nearby" },
  { feed: "discover", href: "/social?feed=discover", label: "Across town" },
] as const;

/** Whose posts to read, with Reels at the end of the row. */
export default function SocialFeedLanes({ feed, onOpenReels }: {
  feed: SocialPostsShellState["feed"];
  onOpenReels?: (opener: HTMLButtonElement) => void;
}) {
  return (
    <div className="socialLaneRow">
      <nav className="socialLaneNav" aria-label="Whose posts">
        {LANES.map((lane) => (
          <IntentLink key={lane.feed} href={lane.href} aria-current={feed === lane.feed ? "page" : undefined}>{lane.label}</IntentLink>
        ))}
      </nav>
      {onOpenReels ? (
        <button type="button" className="socialReelsEntry" aria-haspopup="dialog" onClick={(event) => onOpenReels(event.currentTarget)}>Reels</button>
      ) : null}
    </div>
  );
}
