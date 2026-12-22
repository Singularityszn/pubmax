import { BOARD_EARN_RULES } from "@/lib/points";

// The three tabs a member sees, in their order (SocialSectionTabs).
const TABS = [
  { name: "Feed", line: "Posts and photos from pub nights" },
  { name: "My list", line: "Pubs you've ranked or want to try" },
  { name: "Board", line: "Points for prices you log and new pubs" },
] as const;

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

/** What the Board pays, from the rules the Board itself prints. */
export function SocialDoorPoints() {
  return (
    <section className="socialGatePoints" aria-labelledby="social-gate-points">
      <h2 id="social-gate-points">What earns points</h2>
      <ul>
        {BOARD_EARN_RULES.map(({ key, points, label }) => (
          <li key={key}>
            <span>{label}</span>
            <b>+{points}</b>
          </li>
        ))}
      </ul>
    </section>
  );
}
