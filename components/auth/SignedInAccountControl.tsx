"use client";

// The signed-in half of SignInButton. It loads only once a session exists, so
// a signed-out page never downloads the avatar, the profile card read, the
// account menu or the device-account switcher. SignInButton keeps the menu and
// operation state, so this part only draws them.

import type { Route } from "next";
import { usePathname } from "next/navigation";
import { useLayoutEffect, type RefObject } from "react";

import AccountErrorNotice from "@/components/auth/AccountErrorNotice";
import AccountMenu from "@/components/auth/AccountMenu";
import ClerkAccountSlot from "@/components/auth/ClerkAccountSlot";
import { useAuth, type SignOutScope } from "@/components/auth/authContext";
import { useDeviceAccounts } from "@/components/auth/useDeviceAccounts";
import { usePublicProfileCard } from "@/components/auth/usePublicProfileCard";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { ARRIVAL_FROM_PARAM, LOGIN_ADD_ACCOUNT_PARAM } from "@/lib/arrivalWelcome";
import { authAvatarInitials } from "@/lib/authAvatarInitials";
import { isClerkProductSessionAvailable } from "@/lib/clerkAvailability";
import { displayHandle, handleOnly } from "@/lib/handleDisplay";

/**
 * The same page, told that the arriving person already has a session and wants a
 * second account. Without the flag /login answers the signed-in card, so the
 * switcher's Add account would land somewhere with no form on it.
 */
function addAccountLoginHref(pathname: string | null): Route {
  const params = new URLSearchParams({ [LOGIN_ADD_ACCOUNT_PARAM]: "1" });
  if (pathname && pathname.startsWith("/")) {
    params.set(ARRIVAL_FROM_PARAM, pathname);
  }
  return `/login?${params.toString()}`;
}

/**
 * What the nav may call this person, from the three sources that know: the
 * public profile they authored, the identity provider that signed them in, and
 * the handle they claimed. The email is the last resort for the trigger's
 * accessible name and never the card's name, and never the letter on the chip:
 * a person who claimed a handle is not the first letter of their login.
 */
function accountIdentity(
  metadata: Record<string, unknown>,
  email: string | undefined,
  handle: string | null,
  card: { displayName?: string; avatarUrl?: string } | null,
): { navName: string; cardName: string; avatar: string } {
  const providerName =
    (typeof metadata.full_name === "string" && metadata.full_name)
    || (typeof metadata.name === "string" && metadata.name)
    || "";
  return {
    navName:
      card?.displayName
      || providerName
      || (handle ? displayHandle(handle) : "")
      || email
      || "Signed in",
    cardName: card?.displayName || providerName || (handle ? handleOnly(handle) : "Your account"),
    avatar: card?.avatarUrl ?? "",
  };
}

export type SignedInAccountControlProps = {
  compact: boolean;
  clientHydrated: boolean;
  menuId: string;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  rootRef: RefObject<HTMLDivElement | null>;
  menuRef: RefObject<HTMLDivElement | null>;
  triggerRef: RefObject<HTMLButtonElement | null>;
  /** True while any sign-in or sign-out operation owns the controls. */
  busy: boolean;
  error: string | null;
  onSignOut: (scope?: SignOutScope) => void;
  /** Called once the control is drawn, so SignInButton can return focus to it. */
  onReady?: () => void;
};

export default function SignedInAccountControl({
  compact,
  clientHydrated,
  menuId,
  menuOpen,
  onToggleMenu,
  onCloseMenu,
  rootRef,
  menuRef,
  triggerRef,
  busy,
  error,
  onSignOut,
  onReady,
}: SignedInAccountControlProps): React.JSX.Element | null {
  const { user, handle: accountHandle, clerkIntegrationConfigured, switchAccount } = useAuth();
  // ONE live read of the remembered-account lane on the page. The card derives
  // its list and its sign-out scope from this, so neither can drift.
  const deviceAccounts = useDeviceAccounts();
  const pathname = usePathname();
  // The owned avatar and public display name come from the same public profile
  // read the profile page uses. The chip wears the face and the card names the
  // person, so both ask on every page: a card read in the last minute is
  // answered from this tab's own snapshot, and the hook holds the answer against
  // the handle it is about, so a switch cannot leave the previous account's face
  // above the new account's @handle.
  const card = usePublicProfileCard(accountHandle);
  useLayoutEffect(() => { onReady?.(); }, [onReady]);

  if (!user) return null;
  const clerkSessionAvailable = isClerkProductSessionAvailable(user, clerkIntegrationConfigured);
  const { navName: name, cardName, avatar } = accountIdentity(
    (user.user_metadata ?? {}) as Record<string, unknown>,
    user.email,
    accountHandle,
    card,
  );
  const avatarControl = (
    <HandleAvatar
      key={`${user.id}:${accountHandle ?? ""}`}
      handle={accountHandle ?? ""}
      avatarUrl={avatar}
      displayName={name}
      initials={authAvatarInitials(name)}
      className="authAvatarFallback"
      imageClassName="authAvatar"
      size={28}
      decorativeInitials
    />
  );

  if (compact) {
    // The card names the person, not their login. A claimed handle is the
    // identity PUBMAXX knows them by, so it leads; the email is account
    // plumbing and sits quietly at the foot. Without a claimed handle the
    // links point at /u/you, which is the claim surface itself.
    return (
      <div
        className="authUser authUserNav authUserNavAccount"
        ref={rootRef}
        data-auth-configured="true"
        data-auth-resolved={clientHydrated ? "true" : "false"}
      >
        <div className="authCompact">
          <button
            type="button"
            ref={triggerRef}
            className="authCompactTrigger"
            onClick={onToggleMenu}
            aria-expanded={menuOpen}
            aria-controls={menuId}
            aria-haspopup="true"
            aria-label={`Account options for ${name}`}
          >
            <span className="authCompactIcon" aria-hidden="true">{avatarControl}</span>
            <span className="authCompactLabel">
              <span>Account</span>
            </span>
          </button>
          <AccountErrorNotice error={error} />
          {menuOpen ? (
            <AccountMenu
              id={menuId}
              menuRef={menuRef}
              name={cardName}
              handle={accountHandle}
              {...(user.email ? { email: user.email } : {})}
              {...(avatar ? { avatarUrl: avatar } : {})}
              signOutDisabled={busy}
              onSignOut={onSignOut}
              onNavigate={onCloseMenu}
              activeUserId={user.id}
              deviceAccounts={deviceAccounts}
              onSwitchAccount={switchAccount}
              addAccountHref={addAccountLoginHref(pathname)}
              extraControls={clerkSessionAvailable ? <ClerkAccountSlot /> : null}
            />
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div
      className="authUser"
      data-auth-configured="true"
      data-auth-resolved={clientHydrated ? "true" : "false"}
    >
      {avatarControl}
      <span className="authName">{name}</span>
      <button
        type="button"
        className="authSignOut"
        onClick={() => onSignOut("account")}
        disabled={busy}
      >
        Sign out
      </button>
      {clerkSessionAvailable ? <ClerkAccountSlot /> : null}
      <AccountErrorNotice error={error} />
    </div>
  );
}
