import type { Route } from "next";
import Link from "next/link";
import Screen from "@/components/ui/screen";

import PubStreetArt from "./PubStreetArt";
import "./socialSignInGate.css";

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
        lede="See what your mates are up to, and share your own pub nights."
        primary={<Link<string> prefetch={false} href={signInHref}>Sign in</Link>}
        primaryShape="pill"
        secondary={<Link prefetch={false} href="/map">Explore</Link>}
      />
    </main>
  );
}
