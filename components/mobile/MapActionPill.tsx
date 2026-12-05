"use client";

import dynamic from "next/dynamic";

import { useAuth } from "@/components/auth/authContext";
import { PalTopBarButton } from "@/components/nav/PalNavButton";

// The phone map has no top bar, so its header action pill stands alone in the
// top corner: the Pal's door first, as in every other bar (SiteNav.tsx), then
// notifications and Messages. Those two are signed-in only, so a stranger
// downloads neither and the pins keep the network.
const SignedInDoors = dynamic(() => import("./MapSignedInDoors"), { ssr: false, loading: () => null });

export default function MapActionPill(): React.JSX.Element {
  const signedIn = Boolean(useAuth().user);
  return (
    <nav className="siteNavActions mapActionPill" aria-label="Pub Pal and messages">
      <PalTopBarButton pathname="/map" />
      {signedIn ? <SignedInDoors /> : null}
    </nav>
  );
}
