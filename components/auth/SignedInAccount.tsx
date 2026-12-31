import type { Route } from "next";
import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import {
  ChartNoAxesColumn,
  ChevronRight,
  Film,
  ListOrdered,
  Map as MapIcon,
  MessageCircle,
  Stamp,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

import AccountDeviceControls from "@/components/auth/AccountDeviceControls";
import type { SignOutScope } from "@/components/auth/AuthProvider";
import type { PublicProfileCard } from "@/components/auth/publicProfileCard";
import { usePublicProfileCard } from "@/components/auth/usePublicProfileCard";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { Button } from "@/components/ui/button";
import { avatarInitialFromHandle } from "@/lib/profileHandle";
import type { DeviceAccountRecord } from "@/lib/deviceAccountSessions";
import type { DeviceAccountSwitchOutcome } from "@/lib/deviceAccountSwitch";
import { displayHandle, handleOnly } from "@/lib/handleDisplay";

import "./signedInAccount.css";

/**
 * What the signed-in card calls this person: the name on their public profile,
 * then the handle they claimed, then the one their identity provider gave. The
 * email is a last resort and never the card's name; it is printed once, under
 * the name, as account plumbing.
 */
function displayName(
  user: {
    email?: string | null;
    user_metadata?: Record<string, unknown> | null;
  },
  card: PublicProfileCard | null,
  handle: string | null,
): string {
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  return (
    card?.displayName ||
    (handle ? displayHandle(handle) : "") ||
    (typeof meta.full_name === "string" && meta.full_name) ||
    (typeof meta.name === "string" && meta.name) ||
    user.email ||
    "Signed in"
  );
}

type AccountRow = { href: Route; icon: LucideIcon; title: string; note?: string };

/** Only pages that exist. Each page asks for a handle or an entry itself. */
function accountRows(profile: string): AccountRow[] {
  return [
    { href: `${profile}#passport-been` as Route, icon: Stamp, title: "Pint Passport" },
    { href: "/social/list", icon: ListOrdered, title: "My pubs", note: "Rank your visits and plan the next one" },
    { href: "/social", icon: UsersRound, title: "Find your mates" },
    { href: "/pal", icon: MessageCircle, title: "Pub Pal" },
    { href: "/social/leaderboard", icon: ChartNoAxesColumn, title: "Leaderboard" },
    { href: "/pal#year-in-pints", icon: Film, title: "Year in Pints" },
  ];
}

/**
 * The already-signed-in state: who you are here, the pages that are yours, and the map.
 *
 * This is the account home on a PHONE, because the nav account card is hidden
 * below 640px, so it carries the same device controls that card does: switch to
 * another account signed in here, add one, and leave at either scope.
 */
export default function SignedInAccount({
  user,
  handle,
  busy,
  onSignOut,
  activeUserId,
  deviceAccounts,
  onSwitchAccount,
  addAccountHref,
}: {
  user: {
    email?: string | null;
    user_metadata?: Record<string, unknown> | null;
  };
  handle: string | null;
  busy: boolean;
  onSignOut: (scope: SignOutScope) => void;
  activeUserId: string | null;
  deviceAccounts: readonly DeviceAccountRecord[];
  onSwitchAccount: (userId: string) => Promise<DeviceAccountSwitchOutcome>;
  addAccountHref: Route;
}): React.JSX.Element {
  const card = usePublicProfileCard(handle);
  const avatar = card?.avatarUrl;
  const name = displayName(user, card, handle);
  // The handle is how people find them, so it sits under a name that is not it.
  const handleLine = handle && name !== displayHandle(handle) ? displayHandle(handle) : null;
  const emailLine = user.email && name !== user.email ? user.email : null;
  const profile = handle ? `/u/${handleOnly(handle)}` : "/u/you";
  const editHref = (handle ? `${profile}?edit=1` : profile) as Route;
  return (
    <section className="loginPageSignedIn" aria-label="Signed-in account">
      <div className="loginPageIdentity">
        <HandleAvatar
          key={`${activeUserId ?? ""}:${handle ?? ""}`}
          handle={handle ?? ""}
          avatarUrl={avatar}
          displayName={name}
          initials={avatarInitialFromHandle(handle ?? "", name)}
          className="authAvatarFallback loginPageAvatar"
          imageClassName="authAvatar loginPageAvatar"
          size={48}
        />
        <div className="loginPageIdentityText">
          <p className="loginPageWho">{name}</p>
          {handleLine ? <p className="loginPageHandle">{handleLine}</p> : null}
          {emailLine ? <p className="loginPageEmail">{emailLine}</p> : null}
        </div>
        <Link<string> className="signedInEdit" href={editHref} prefetch={false}>
          {handle ? "Edit" : "Your profile"}
        </Link>
      </div>
      <nav className="signedInRows" aria-label="Your pages">
        {accountRows(profile).map(({ href, icon: Icon, title, note }) => (
          <Link<string> key={title} href={href} prefetch={false}>
            <Icon size={ICON_SIZE.inline} aria-hidden="true" />
            <span><strong>{title}</strong>{note ? <small>{note}</small> : null}</span>
            <ChevronRight size={ICON_SIZE.inline} aria-hidden="true" />
          </Link>
        ))}
      </nav>
      <div className="signedInExplore">
        <Button asChild variant="primary" size="large" shape="pill">
          <Link href="/map" prefetch={false}><MapIcon size={ICON_SIZE.inline} aria-hidden="true" /> Explore the map</Link>
        </Button>
      </div>
      <div className="loginPageActions">
        <AccountDeviceControls
          handle={handle}
          activeUserId={activeUserId}
          deviceAccounts={deviceAccounts}
          onSwitchAccount={onSwitchAccount}
          addAccountHref={addAccountHref}
          onSignOut={onSignOut}
          signOutDisabled={busy}
          signOutClassName="authSignOut loginPageSignOut"
        />
      </div>
    </section>
  );
}
