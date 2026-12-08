"use client";

import type { Route } from "next";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import AccountDeviceControls from "@/components/auth/AccountDeviceControls";
import type { SignOutScope } from "@/components/auth/AuthProvider";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { authAvatarInitials } from "@/lib/authAvatarInitials";
import type { DeviceAccountRecord } from "@/lib/deviceAccountSessions";
import type { DeviceAccountSwitchOutcome } from "@/lib/deviceAccountSwitch";
import { displayHandle, handleOnly } from "@/lib/handleDisplay";

/**
 * The signed-in account card in the nav.
 *
 * It names the person PUBMAXX knows: their face, their display name and their
 * @handle, then the three places they actually go. The email address is account
 * plumbing, so it sits last and quiet rather than standing in for a name. A
 * person with no claimed handle yet gets the same card pointed at /u/you, which
 * is where they claim one.
 *
 * When the device holds a second account it also holds the way between them, and
 * the way out gains a scope. Both live in `AccountDeviceControls`, which the
 * signed-in card on /login shares, because that page is the account home on a
 * phone (this card is hidden below 640px).
 */
export default function AccountMenu({
  id,
  menuRef,
  name,
  handle,
  email,
  avatarUrl,
  signOutDisabled,
  onSignOut,
  onNavigate,
  activeUserId = null,
  deviceAccounts = [],
  onSwitchAccount,
  addAccountHref = "/login",
  extraControls,
}: {
  id: string;
  menuRef?: React.Ref<HTMLDivElement>;
  name: string;
  handle: string | null;
  email?: string;
  avatarUrl?: string;
  signOutDisabled?: boolean;
  onSignOut: (scope: SignOutScope) => void;
  onNavigate?: () => void;
  /** The account this card is about, so the switcher can leave it out. */
  activeUserId?: string | null;
  /** Every account signed in on this device. Read once by the nav host. */
  deviceAccounts?: readonly DeviceAccountRecord[];
  onSwitchAccount?: (userId: string) => Promise<DeviceAccountSwitchOutcome>;
  addAccountHref?: Route;
  extraControls?: ReactNode;
}): React.JSX.Element {
  const [pane, setPane] = useState<"main" | "help">("main");
  // /u/[handle] is a dynamic route, so these three need a cast.
  const profilePath = (handle ? `/u/${handleOnly(handle)}` : "/u/you") as Route;
  const wantedPath = `${profilePath}#wanted` as Route;
  const editPath = `${profilePath}?edit=1` as Route;
  return (
    <div className="authMenu authAccountMenu" id={id} aria-label="Account options" ref={menuRef}>
      {pane === "help" ? (
        <div className="barHatchPane" aria-label="Help and feedback">
          <button
            type="button"
            className="barHatchBack"
            onClick={() => setPane("main")}
          >
            ← Back to account
          </button>
          <p className="barHatchTitle">How can we help?</p>
          <nav className="authAccountLinks" aria-label="Help options">
            <Link href="/map" prefetch={false} onClick={onNavigate}>
              Wrong pint price? Pick a pub on the map
            </Link>
            <Link href="/feedback" prefetch={false} onClick={onNavigate}>
              Send product feedback
            </Link>
            <Link href="/help" prefetch={false} onClick={onNavigate}>
              Help, safety &amp; account guide
            </Link>
          </nav>
        </div>
      ) : (
        <>
          <div className="authAccountCard">
            <HandleAvatar
              handle={handle ?? ""}
              avatarUrl={avatarUrl}
              displayName={name}
              // The nav chip's own letters, so the chip and this card agree.
              initials={authAvatarInitials(name)}
              className="authAccountAvatar authAccountAvatarFallback"
              imageClassName="authAccountAvatar"
              size={44}
            />
            <span className="authAccountCardText">
              <span className="authAccountName">{name}</span>
              <span className="authAccountHandle">
                {handle ? displayHandle(handle) : "Claim your @handle"}
              </span>
            </span>
          </div>

          <nav className="authAccountLinks" aria-label="Your pages">
            <Link href="/messages" prefetch={false} onClick={onNavigate}>
              Messages
            </Link>
            <Link href="/activity" prefetch={false} onClick={onNavigate}>
              Notifications
            </Link>
            <Link<string> href={profilePath} onClick={onNavigate}>
              Your profile
            </Link>
            <Link<string> href={wantedPath} onClick={onNavigate}>
              Your pubs to try
            </Link>
            <Link<string> href={editPath} onClick={onNavigate}>
              Edit profile
            </Link>
            <button
              type="button"
              className="barHatchTrigger"
              onClick={() => setPane("help")}
            >
              Help &amp; feedback →
            </button>
          </nav>

          {email ? <p className="authAccountEmail">{email}</p> : null}

          <AccountDeviceControls
            handle={handle}
            activeUserId={activeUserId}
            deviceAccounts={deviceAccounts}
            {...(onSwitchAccount ? { onSwitchAccount } : {})}
            addAccountHref={addAccountHref}
            onSignOut={onSignOut}
            signOutDisabled={Boolean(signOutDisabled)}
            {...(onNavigate ? { onNavigate } : {})}
          />
          {extraControls}
        </>
      )}
    </div>
  );
}
