import type { Route } from "next";
import Link from "next/link";
import { Bookmark, MapPin, Trophy } from "lucide-react";

import Screen from "@/components/ui/screen";
import { ICON_SIZE } from "@/lib/iconScale";

import PubStreetArt from "./PubStreetArt";
import "./socialSignInGate.css";

const REASONS = [
  { Icon: MapPin, title: "See where they drink", body: "Your mates’ prices and pubs, as they log them." },
  { Icon: Trophy, title: "Climb the board", body: "Points for every price and every pub you prove." },
  { Icon: Bookmark, title: "Keep your list", body: "The pubs you’ve been to and the ones you want to try." },
] as const;

/** Social for a signed-out reader: what is behind the door, then one way in. */
export default function SocialSignInGate({ signInHref }: { signInHref: Route }) {
  return (
    <main className="socialGate" id="main">
      <div className="socialGateArt">
        <PubStreetArt />
      </div>
      <Screen
        as="div"
        title="Your mates, their pints"
        titleId="social-gate-title"
        answer={
          <ul className="socialGateReasons">
            {REASONS.map(({ Icon, title, body }) => (
              <li key={title}>
                <Icon size={ICON_SIZE.control} aria-hidden="true" />
                <span>
                  <b>{title}</b>
                  <small>{body}</small>
                </span>
              </li>
            ))}
          </ul>
        }
        primary={<Link<string> prefetch={false} href={signInHref}>Sign in</Link>}
        primaryShape="pill"
        secondary={<Link prefetch={false} href="/map">Explore</Link>}
      >
        <p className="socialGateFine">Pick a handle so mates can find you. You only sign in once.</p>
      </Screen>
    </main>
  );
}
