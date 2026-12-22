import { BOARD_EARN_RULES } from "@/lib/points";

// The three tabs a member sees, in their order (SocialSectionTabs).
const TABS = [
  { name: "Feed", line: "Posts and photos from pub nights" },
  { name: "My list", line: "Pubs you've ranked or want to try" },
  { name: "Board", line: "Earn points and rank against your mates" },
] as const;

// The Board's own labels are short for people who know them. These say what to do.
const EARN_LABELS: Record<(typeof BOARD_EARN_RULES)[number]["key"], string> = {
  priceLogged: "Log a price",
  priceChecked: "Your price gets confirmed",
  been: "Log a pub that's new to you",
  district: "Log every pub we list in a postcode",
};

/** What each Social tab holds. It shows no person, post or pub. */
export default function SocialDoorPreview() {
  return (
    <ul className="socialGatePreview">
      {TABS.map(({ name, line }) => (
        <li key={name}>
          <strong>{name}</strong>
          <span>{line}</span>
        </li>
      ))}
    </ul>
  );
}

/** What the Board pays, at the values the Board itself prints. */
export function SocialDoorPoints() {
  return (
    <section className="socialGatePoints" aria-labelledby="social-gate-points">
      <h2 id="social-gate-points">What earns points</h2>
      <ul>
        {BOARD_EARN_RULES.map(({ key, points }) => (
          <li key={key}>
            <span>{EARN_LABELS[key]}</span>
            {/* A daily cap can trim the award for a confirmed price. */}
            <b>{key === "priceChecked" ? "up to " : null}+{points}</b>
          </li>
        ))}
      </ul>
    </section>
  );
}
