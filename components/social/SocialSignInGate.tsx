import type { Route } from "next";
import Link from "next/link";
import MapDoorLink from "@/components/nav/MapDoorLink";
import Screen from "@/components/ui/screen";

import PubStreetArt from "./PubStreetArt";
import SocialDoorPreview, { SocialDoorPoints } from "./SocialDoorPreview";
import "./socialSignInGate.css";

/** Social for a signed-out reader: what is behind the door, then one way in. */
export default function SocialSignInGate({ signInHref, inbox = false }: { signInHref: Route; inbox?: boolean }) {
  return (
    <main className={inbox ? "socialGate" : "socialGate socialGate--preview"} id="main">
      <div className="socialGateArt">
        <PubStreetArt />
      </div>
      <Screen
        as="div"
        className="socialGateHead"
        title={inbox ? "Messages" : "Your mates, their pints"}
        titleId="social-gate-title"
        lede={inbox ? "Sign in to read and send messages." : undefined}
        answer={inbox ? undefined : <SocialDoorPreview />}
        primary={<Link<string> prefetch={false} href={signInHref}>Sign in</Link>}
        primaryShape="pill"
        secondary={inbox ? <MapDoorLink>Explore</MapDoorLink> : <MapDoorLink door="/map?log=1">Log a price</MapDoorLink>}
      />
      {inbox ? null : <SocialDoorPoints />}
    </main>
  );
}
