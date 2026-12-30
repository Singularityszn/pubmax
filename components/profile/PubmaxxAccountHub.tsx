"use client";

import OpenToNewPeoplePref from "@/components/profile/OpenToNewPeoplePref";
import NightProfileControls from "@/components/profile/NightProfileControls";
import { FormEvent, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";

import SignInButton from "@/components/auth/SignInButton";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import FoundersWallLink from "@/components/founding/FoundersWallLink";
import FoundingMemberCard from "@/components/founding/FoundingMemberCard";
import { trackEvent } from "@/lib/analytics";
import AnalyticsSwitch from "@/components/AnalyticsSwitch";
import {
  accountBoundFetch,
  captureAccountAuth,
  type AccountAuthSnapshot,
} from "@/lib/accountBoundFetch";
import {
  AuthActionSessionError,
  authedActionFetch,
} from "@/lib/authedFetch";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { discardBody } from "@/lib/responseBody";
import { emitIdentityHandleChanged, syncDeviceHandle } from "@/lib/identityClient";
import { CURRENT_IDENTITY_PATH, readCurrentIdentity } from "@/lib/currentIdentityRead";
import PrivateIdentityEditor from "@/components/identity/PrivateIdentityEditor";
import SetAccountPassword from "@/components/auth/SetAccountPassword";
import AccountExportCard from "@/components/profile/AccountExportCard";
import BlockedAccountsCard from "@/components/profile/BlockedAccountsCard";
import ChangeEmailCard from "@/components/profile/ChangeEmailCard";
import AccountLegalRow from "@/components/profile/AccountLegalRow";
import DeleteAccountCard from "@/components/profile/DeleteAccountCard";
import NightMemoryStudio from "@/components/profile/NightMemoryStudio";
import PlanPushPref from "@/components/profile/PlanPushPref";
import SettingsLinkOpener from "@/components/profile/SettingsLinkOpener";
import SettingsRow from "@/components/profile/SettingsRow";
import StepOutNudgePref from "@/components/profile/StepOutNudgePref";
import PriceAlertPref from "@/components/profile/PriceAlertPref";
import AppearancePref from "@/components/profile/AppearancePref";
import FindYourLot from "@/components/social/FindYourLot";
import ReferralFollowBack from "@/components/social/ReferralFollowBack";
import StarterPacks from "@/components/social/StarterPacks";
import {
  REFERRAL_RECOGNITION_NOTE,
  referralMarkDetail,
  referralMilestoneReached,
} from "@/lib/referrals";
import type { ReferralPrivateStatus } from "@/lib/referralStore";
import {
  DEFAULT_NIGHT_PROFILE_INPUT,
  nightProfileInput,
  type NightProfile,
  type NightProfileInput,
} from "@/lib/nightProfile";
import {
  confirmedNightProfileMerge,
  nightProfileMergeState,
  readDeviceNightProfile,
  subscribeDeviceNightProfile,
  mirrorAccountNightProfileToDevice,
  type NightProfileMergeChoice,
  type NightProfileMergeState,
} from "@/lib/nightProfileClient";
import {
  confirmedPlanRecapClaim,
  planRecapClaimMergeState,
  type PlanRecapClaimChoice,
  type PlanRecapClaimMergeState,
} from "@/lib/planRecapClaim";
import {
  beginRecapWrite,
  listPendingPlanRecaps,
  resolvePendingPlanRecap,
  subscribeAnyPendingPlanRecap,
  type PendingPlanRecap,
  type RecapWrite,
} from "@/lib/planRecap";
import { restorePlanCapability } from "@/lib/planSessionCapability";
import { readProviderIdentityRevision, readProviderAccountSignal } from "@/lib/authProviderRevision";
import { listEnabledCities } from "@/lib/cities";
import { getNightAreasForCity } from "@/lib/nightAreas";
import { useSocialFriendsLaunch } from "@/lib/useSocialFriendsLaunch";
import {
  readWebShareAvailable,
  serverWebShareAvailable,
  subscribeWebShare,
} from "@/lib/webShareAvailable";

const DAYPART_LABELS: Record<NightProfileInput["context"]["daypart"], string> = {
  daytime: "Daytime",
  after_work: "After work",
  evening: "Evening",
  late_night: "Late night",
  get_home: "Get home",
};

function DeviceNightProfileReadout({
  profile,
}: {
  profile: NightProfileInput;
}): React.JSX.Element {
  const city =
    listEnabledCities().find((entry) => entry.id === profile.cityId)?.displayName
    ?? profile.cityId;
  const patch = profile.context.nightArea
    ? getNightAreasForCity(profile.cityId).find(
        (area) => area.slug === profile.context.nightArea,
      )?.name ?? profile.context.nightArea
    : "No preference";
  const budget = profile.context.budget.charAt(0).toUpperCase() + profile.context.budget.slice(1);

  return (
    <section className="accountHubDeviceNightProfile" aria-labelledby="device-night-profile-title">
      <p className="profileSectionKicker">Night preferences</p>
      <h3 id="device-night-profile-title">Saved on this device</h3>
      <p className="accountHubNightProfile">
        {city} · {patch} · {DAYPART_LABELS[profile.context.daypart]} · {budget} budget
        {profile.context.zeroProof ? " · alcohol-free" : ""}
      </p>
      <p>Sign in to edit this on your account and sync it across devices.</p>
    </section>
  );
}


function ReferralInviteCard({
  status,
  busy,
  link,
  notice,
  shareSupported,
  onInvite,
  onCopy,
  onShare,
}: {
  status: ReferralPrivateStatus | null;
  busy: boolean;
  link: string | null;
  notice: string;
  shareSupported: boolean;
  onInvite: () => void;
  onCopy: () => void;
  onShare: () => void;
}): React.JSX.Element {
  const qualified = status?.qualifiedCount ?? 0;
  const referralLabel = qualified === 1 ? "qualified referral" : "qualified referrals";
  // The mark is recognition, so it is printed and never branched on: no surface
  // reads it to decide whether anything runs (`lib/referrals.ts` owns the law).
  const mark = status?.mark ?? null;
  return (
    <div className="accountHubReferral">
      <h3>Invite a mate</h3>
      <p>
        A referral counts after your mate signs up and logs their first accepted
        contribution.
      </p>
      {status ? (
        <p className="accountHubReferralProgress">
          {qualified} {referralLabel}.{" "}
          {status.nextMilestone
            ? `Next milestone: ${status.nextMilestone}.`
            : "All three milestones recorded."}
        </p>
      ) : null}
      {mark ? (
        <p
          className="accountHubReferralMark"
          title={referralMarkDetail(referralMilestoneReached(qualified)) ?? undefined}
        >
          {mark}
        </p>
      ) : null}
      <small>{REFERRAL_RECOGNITION_NOTE}</small>
      {!link ? (
        <Button variant="secondary" type="button" disabled={busy} onClick={onInvite}>
          {busy ? "Getting your link…" : "Invite a mate"}
        </Button>
      ) : (
        <>
          <label className="accountHubReferralLink">
            Your invite link
            <input type="url" readOnly value={link} onFocus={(event) => event.target.select()} />
          </label>
          <div className="accountHubActions">
            <Button variant="secondary" type="button" onClick={onCopy}>Copy link</Button>
            {shareSupported ? (
              <Button variant="secondary" type="button" onClick={onShare}>Share…</Button>
            ) : null}
          </div>
        </>
      )}
      {notice ? (
        <small className="accountHubReferralNotice" role="status">{notice}</small>
      ) : null}
    </div>
  );
}

function AccountHandleEditor({
  auth,
  identityResolved,
}: {
  auth: AccountAuthSnapshot;
  identityResolved: boolean;
}): React.JSX.Element | null {
  const router = useRouter();
  const [handle, setHandle] = useState("");
  const [currentHandle, setCurrentHandle] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const active = useRef(true);

  useEffect(() => {
    if (!identityResolved) return;
    active.current = true;
    const controller = new AbortController();
    void readCurrentIdentity(auth.userId, () =>
      accountBoundFetch(auth, CURRENT_IDENTITY_PATH, {}),
    ).then((response) => {
      const body = response.body as
        | { handle?: string | null; error?: string }
        | null;
      if (controller.signal.aborted) return;
      if (!response.ok) {
        setMessage(errorMessageFrom(body, "Your handle could not be loaded."));
        return;
      }
      const owned = body?.handle ?? null;
      setCurrentHandle(owned);
      setHandle(owned ?? "");
    }).catch(() => {
      if (!controller.signal.aborted) {
        setMessage("Your handle could not be loaded.");
      }
    });
    return () => {
      active.current = false;
      controller.abort();
    };
  }, [auth, identityResolved]);

  async function rename(event: FormEvent) {
    event.preventDefault();
    if (!currentHandle) return;
    setMessage("");
    try {
      const response = await accountBoundFetch(
        auth,
        "/api/identity/handle/rename",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ handle }),
        },
      );
      const body = await response.json().catch(() => ({})) as {
        handle?: string;
        error?: string;
      };
      if (!active.current) return;
      if (!response.ok || !body.handle) {
        setMessage(errorMessageFrom(body, "That handle is unavailable."));
        return;
      }
      syncDeviceHandle(localStorage, body.handle);
      emitIdentityHandleChanged({ ownerId: auth.userId, handle: body.handle });
      router.push(`/u/${encodeURIComponent(body.handle)}`);
    } catch {
      if (active.current) setMessage("That handle could not be saved.");
    }
  }

  if (!identityResolved) return null;

  if (!currentHandle) {
    return (
      <div>
        <h3>Claim your @handle</h3>
        <p>
          Finish the setup dialog to claim your public handle.
        </p>
        {message ? <small role="status">{message}</small> : null}
      </div>
    );
  }

  return (
    <form onSubmit={rename}>
      <h3>Your @handle</h3>
      <input
        value={handle}
        onChange={(event) => setHandle(event.target.value)}
        pattern="[A-Za-z0-9_]{3,30}"
        placeholder="night_owl"
        required
      />
      <Button variant="secondary" type="submit">Rename handle</Button>
      <small>You can rename once every 30 days. Old links keep working.</small>
      {message ? <small role="status">{message}</small> : null}
    </form>
  );
}

export default function PubmaxxAccountHub() {
  const { accountRevision, user, loading, session, identityResolved } = useAuth();
  const viewerSession = useViewerSession();
  const socialFriendsLaunchEnabled = useSocialFriendsLaunch();
  const accountAuth = useMemo(
    () => captureAccountAuth(user?.id ?? null, session),
    [session, user?.id],
  );
  const [accountNightProfile, setAccountNightProfile] = useState<NightProfile | null>(null);
  const [nightProfileLoaded, setNightProfileLoaded] = useState(false);
  const [nightProfileError, setNightProfileError] = useState(false);
  const [nightProfileSaveMessage, setNightProfileSaveMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  // Bumping re-runs the signed-in account loads: the silent post-sign-in retry
  // and the visible Try again affordance both go through here.
  const [accountLoadNonce, setAccountLoadNonce] = useState(0);
  const nightProfileAutoRetried = useRef(false);
  const nightProfileOwnerRef = useRef<string | null>(null);
  const [deviceNightProfile, setDeviceNightProfile] = useState<NightProfileInput | null>(null);
  const [nightProfileDraft, setNightProfileDraft] = useState<NightProfileInput | null>(null);
  const [mergeDeferred, setMergeDeferred] = useState(false);
  const [devicePlanRecaps, setDevicePlanRecaps] = useState<PendingPlanRecap[]>([]);
  const [memoryCompletionIds, setMemoryCompletionIds] = useState<string[]>([]);
  const [memoriesRevision, setMemoriesRevision] = useState(0);
  const [planRecapMergeLoaded, setPlanRecapMergeLoaded] = useState(false);
  const [planRecapMergeDeferred, setPlanRecapMergeDeferred] = useState(false);
  const [message, setMessage] = useState("");
  const [referralStatus, setReferralStatus] = useState<ReferralPrivateStatus | null>(null);
  const [referralLink, setReferralLink] = useState<string | null>(null);
  const [referralBusy, setReferralBusy] = useState(false);
  const [referralNotice, setReferralNotice] = useState("");
  const [referralStateRevision, setReferralStateRevision] = useState(accountRevision);
  const accountRevisionRef = useRef(accountRevision);

  useEffect(() => {
    accountRevisionRef.current = accountRevision;
  }, [accountRevision]);

  const shareSupported = useSyncExternalStore(
    subscribeWebShare,
    readWebShareAvailable,
    serverWebShareAvailable,
  );

  useEffect(() => {
    void Promise.resolve().then(() => {
      setReferralStateRevision(accountRevision);
      setReferralStatus(null);
      setReferralLink(null);
      setReferralBusy(false);
      setReferralNotice("");
    });
  }, [accountRevision]);

  useEffect(() => {
    if (!user) return;
    // A fresh account gets a fresh retry budget; a nonce bump (retry) keeps
    // the spent one so a dead backend cannot loop silent refetches.
    if (nightProfileOwnerRef.current !== user.id) {
      nightProfileOwnerRef.current = user.id;
      nightProfileAutoRetried.current = false;
    }
    const controller = new AbortController();
    const requestRevision = accountRevision;
    queueMicrotask(() => {
      if (!controller.signal.aborted) {
        setNightProfileLoaded(false);
        setNightProfileError(false);
        setNightProfileSaveMessage(null);
        setAccountNightProfile(null);
        setMergeDeferred(false);
        setPlanRecapMergeLoaded(false);
        setPlanRecapMergeDeferred(false);
        setMemoryCompletionIds([]);
      }
    });
    void Promise.allSettled([
      authedActionFetch("/api/me/night-profile", { signal: controller.signal }, { requiresIdentity: true }),
      socialFriendsLaunchEnabled
        ? authedActionFetch("/api/referrals/status", { signal: controller.signal }, { requiresIdentity: true })
        : Promise.resolve(null),
      authedActionFetch("/api/me/pending-plan-recaps", { signal: controller.signal }, { requiresIdentity: true }),
    ]).then(async ([nightProfileResult, referralsResult, pendingRecapResult]) => {
      const stale = controller.signal.aborted || accountRevisionRef.current !== requestRevision;
      for (const read of [nightProfileResult, referralsResult, pendingRecapResult]) {
        if (read.status === "fulfilled" && read.value && (stale || !read.value.ok)) discardBody(read.value);
      }
      if (stale) return;
      const nightProfile = nightProfileResult.status === "fulfilled"
        ? nightProfileResult.value
        : null;
      const referrals = referralsResult.status === "fulfilled"
        ? referralsResult.value
        : null;
      const pendingRecaps = pendingRecapResult.status === "fulfilled"
        ? pendingRecapResult.value
        : null;
      if (nightProfile?.ok) {
        const body = await nightProfile.json().catch(() => null) as
          | { profile?: NightProfile | null }
          | null;
        if (controller.signal.aborted || accountRevisionRef.current !== requestRevision) return;
        const profile = body?.profile ?? null;
        setAccountNightProfile(profile);
        setNightProfileDraft(profile ? nightProfileInput(profile) : DEFAULT_NIGHT_PROFILE_INPUT);
        const mirrored = mirrorAccountNightProfileToDevice(profile);
        if (mirrored) setDeviceNightProfile(mirrored);
        setNightProfileError(false);
      } else if (!nightProfileAutoRetried.current) {
        // Right after sign-in the first authed read can race session
        // establishment and 401. That is transient: retry once, quietly,
        // before showing anything. A dead error card here was defect 2.
        nightProfileAutoRetried.current = true;
        window.setTimeout(() => {
          if (!controller.signal.aborted && accountRevisionRef.current === requestRevision) {
            setAccountLoadNonce((n) => n + 1);
          }
        }, 1_200);
      } else {
        setNightProfileError(true);
      }
      if (referrals?.ok) {
        const status = await referrals.json().catch(() => null) as
          | ReferralPrivateStatus
          | null;
        if (status && accountRevisionRef.current === requestRevision) setReferralStatus(status);
      }
      if (pendingRecaps?.ok) {
        const body = await pendingRecaps.json().catch(() => null) as {
          memoryCompletionIds?: string[];
        } | null;
        if (accountRevisionRef.current === requestRevision) {
          setMemoryCompletionIds(body?.memoryCompletionIds ?? []);
        }
      }
      if (!controller.signal.aborted && accountRevisionRef.current === requestRevision) {
        // A failed Night Profile read never counts as loaded: loaded gates the
        // merge prompt and account save, which need the real account row.
        if (nightProfile?.ok) setNightProfileLoaded(true);
        setPlanRecapMergeLoaded(true);
      }
    });
    return () => controller.abort();
  }, [accountLoadNonce, accountRevision, socialFriendsLaunchEnabled, user]);

  useEffect(() => {
    const refresh = () => setDeviceNightProfile(readDeviceNightProfile());
    queueMicrotask(refresh);
    return subscribeDeviceNightProfile(refresh);
  }, [user]);

  useEffect(() => {
    const refresh = () => setDevicePlanRecaps(listPendingPlanRecaps());
    queueMicrotask(refresh);
    return subscribeAnyPendingPlanRecap(refresh);
  }, [user]);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const provider = query.get("socialConnection");
    if (query.get("status") === "connected" && (provider === "x" || provider === "instagram" || provider === "tiktok")) {
      trackEvent("social_account_connected", { provider, connectionType: "oauth" });
    }
  }, []);

  async function confirmProfileMerge(
    state: Exclude<NightProfileMergeState, { kind: "none" }>,
    choice: NightProfileMergeChoice,
  ) {
    const confirmed = confirmedNightProfileMerge(state, choice);
    if (!confirmed.writesAccount) {
      if (state.kind === "conflict") {
        setDeviceNightProfile(mirrorAccountNightProfileToDevice(state.account));
        setNightProfileDraft(nightProfileInput(state.account));
      } else {
        setMergeDeferred(true);
      }
      setMessage("Your account preferences were left unchanged.");
      return;
    }
    const response = await authedActionFetch("/api/me/night-profile", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        profile: confirmed.profile,
        expectedUpdatedAt: confirmed.expectedUpdatedAt,
      }),
    }, { requiresIdentity: true });
    const body = (await response.json().catch(() => ({}))) as {
      profile?: NightProfile;
      error?: string;
      details?: { currentProfile?: NightProfile | null };
    };
    if (!response.ok || !body.profile) {
      if (response.status === 409 && body.details?.currentProfile !== undefined) {
        setAccountNightProfile(body.details.currentProfile);
      }
      setMessage(errorMessageFrom(body, "Your night preferences could not be merged."));
      return;
    }
    setAccountNightProfile(body.profile);
    setNightProfileDraft(nightProfileInput(body.profile));
    setDeviceNightProfile(mirrorAccountNightProfileToDevice(body.profile));
    setMessage("Your account preferences are saved. Your drink choice stays on this device.");
  }

  async function confirmPlanRecapClaim(
    state: Exclude<PlanRecapClaimMergeState, { kind: "none" }>,
    choice: PlanRecapClaimChoice,
  ) {
    const confirmed = confirmedPlanRecapClaim(state, choice);
    if (!confirmed.writesAccount) {
      setPlanRecapMergeDeferred(true);
      setMessage("Your private Memories were left unchanged. The recap stays on this device.");
      return;
    }
    const claimOwnerId = user?.id;
    const requestRevision = accountRevision;
    const signal = readProviderAccountSignal();
    const isCurrentAccount = () => !signal.aborted && readProviderIdentityRevision() === requestRevision;
    if (!isCurrentAccount()) return;
    if (!claimOwnerId) {
      setMessage("Sign in again to bring this recap. Your local draft is safe.");
      return;
    }
    const nextIds = new Set(memoryCompletionIds);
    const writes: Array<{ recap: PendingPlanRecap; write: RecapWrite }> = [];
    try {
      for (const recap of confirmed.recaps) {
        if (!isCurrentAccount()) return;
        const capability = await restorePlanCapability(recap.planId);
        if (!isCurrentAccount()) return;
        if (!capability?.token) {
          setMessage("Open the Plan in this browser before bringing the recap. Your local draft is safe.");
          return;
        }
        const write = beginRecapWrite(recap);
        writes.push({ recap, write });
        // This path receives the Plan's HttpOnly cookie without widening its scope.
        const response = await authedActionFetch(`/api/plans/${recap.planId}/recap`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ memberToken: capability.token, recap, writeId: write.writeId, known: write.known }),
          signal,
        }, { requiresIdentity: true });
        const body = (await response.json().catch(() => ({}))) as {
          memory?: { id: string; ownerId?: string; planCompletionId?: string | null };
          error?: string;
        };
        if (!isCurrentAccount()) return;
        if (!response.ok || !body.memory?.id || body.memory.ownerId !== claimOwnerId
          || body.memory.planCompletionId !== recap.completionId) {
          setMessage(errorMessageFrom(body, "Your private recap could not be brought onto your account."));
          return;
        }
        nextIds.add(recap.completionId);
        setMemoriesRevision((revision) => revision + 1);
      }
      if (!isCurrentAccount()) return;
      // Keep every local draft until the whole batch succeeds. Earlier saves retry idempotently.
      for (const { recap, write } of writes) {
        resolvePendingPlanRecap(recap, "saved", write);
      }
      setMemoryCompletionIds([...nextIds]);
      setDevicePlanRecaps(listPendingPlanRecaps());
      setMessage(
        confirmed.recaps.length > 1
          ? "Your device recaps are now private Memories. Nothing was published."
          : "Your device recap is now a private Memory. Nothing was published.",
      );
    } catch {
      if (!isCurrentAccount()) return;
      setMessage("Your private recap could not be brought onto your account. Your local drafts are safe.");
    }
  }

  async function saveAccountNightProfile() {
    if (!nightProfileDraft || !nightProfileLoaded) return;
    setNightProfileSaveMessage(null);
    const response = await authedActionFetch("/api/me/night-profile", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        profile: nightProfileDraft,
        expectedUpdatedAt: accountNightProfile?.updatedAt ?? null,
      }),
    }, { requiresIdentity: true });
    const body = (await response.json().catch(() => ({}))) as {
      profile?: NightProfile;
      error?: string;
      details?: { currentProfile?: NightProfile | null };
    };
    if (!response.ok || !body.profile) {
      if (response.status === 409 && body.details?.currentProfile) {
        setAccountNightProfile(body.details.currentProfile);
        setNightProfileDraft(nightProfileInput(body.details.currentProfile));
      }
      setNightProfileSaveMessage({ kind: "error", text: errorMessageFrom(body, "Your night preferences could not be saved.") });
      return;
    }
    const input = nightProfileInput(body.profile);
    setAccountNightProfile(body.profile);
    setNightProfileDraft(input);
    setDeviceNightProfile(mirrorAccountNightProfileToDevice(body.profile));
    setNightProfileSaveMessage({ kind: "success", text: "Saved to your account." });
  }

  // Fetch the personal invite link and show it in the card. Sharing and
  // copying are separate buttons: navigator.share needs the user's tap to
  // still count as activation, so it must run synchronously in its own click
  // handler, never after this fetch's await (iOS rejects that silently).
  async function inviteMate() {
    if (referralBusy) return;
    setReferralBusy(true);
    setReferralNotice("");
    const requestRevision = accountRevision;
    try {
      const response = await authedActionFetch("/api/referrals/invite-link", {
        method: "POST",
      }, { requiresIdentity: true });
      const body = (await response.json().catch(() => null)) as {
        url?: string;
        error?: unknown;
      } | null;
      if (!response.ok || !body?.url) {
        setReferralNotice(errorMessageFrom(body, "Your invite link could not be made. Try again."));
        return;
      }
      if (accountRevisionRef.current !== requestRevision) return;
      setReferralLink(body.url);
      setReferralNotice("Your invite link is ready. Copy it or share it.");
    } catch (error) {
      if (accountRevisionRef.current !== requestRevision) return;
      setReferralNotice(
        error instanceof AuthActionSessionError
          ? error.message
          : "Your invite link could not be made. Try again.",
      );
    } finally {
      if (accountRevisionRef.current === requestRevision) setReferralBusy(false);
    }
  }

  const visibleReferralLink = referralStateRevision === accountRevision ? referralLink : null;
  const visibleReferralStatus = referralStateRevision === accountRevision ? referralStatus : null;
  const visibleReferralBusy = referralStateRevision === accountRevision && referralBusy;
  const visibleReferralNotice = referralStateRevision === accountRevision ? referralNotice : "";

  async function copyInviteLink() {
    if (!referralLink) return;
    try {
      await navigator.clipboard.writeText(referralLink);
      setReferralNotice("Invite link copied.");
    } catch {
      setReferralNotice("Copy failed. Select the link above and copy it.");
    }
  }

  function shareInviteLink() {
    if (!referralLink || typeof navigator.share !== "function") return;
    // Called synchronously from the tap so the share sheet keeps its user
    // activation. The promise is observed afterwards; a dismissed sheet is
    // not an error.
    navigator
      .share({
        title: "PUBMAXX",
        text: "Find pub prices and plan a night with your mates on PUBMAXX.",
        url: referralLink,
      })
      .then(() => setReferralNotice("Invite link shared."))
      .catch((error: unknown) => {
        if ((error as { name?: unknown })?.name === "AbortError") return;
        setReferralNotice("Sharing did not open. Copy the link instead.");
      });
  }

  if (loading || viewerSession.unresolved) return <section className="accountHub" aria-busy="true"><p>Loading your account…</p></section>;
  // SIGNED OUT, and the whole point of this branch is that it does NOT ask
  // again. `/u/you` used to say "Sign in" three times over and hand the reader
  // nothing to tap: the passport's own CTA is the one sign-in action on this
  // page, and it is a real link to /login. This block is therefore about what
  // this DEVICE holds, plus the settings a signed-out reader may still change.
  if (viewerSession.signedOut) return (
    <section className="accountHub">
      <p className="profileSectionKicker">Your PUBMAXX</p>
      <h2>On this device</h2>
      <div className="accountHubSignIn">
        <p>Been here taps move when you sign in and open your profile. Night preferences and recaps wait for your choice.</p>
      </div>
      {deviceNightProfile ? <DeviceNightProfileReadout profile={deviceNightProfile} /> : null}
      <div className="accountHubGrid">
        <AppearancePref />
      </div>
      <AccountLegalRow />
      {message ? <p role="status" className="accountHubMessage">{message}</p> : null}
    </section>
  );
  if (!user) return <section className="accountHub" aria-busy="true"><p>Loading your account…</p></section>;

  const mergeState = mergeDeferred || !nightProfileLoaded
    ? ({ kind: "none" } as const)
    : nightProfileMergeState(deviceNightProfile, accountNightProfile);

  const planRecapMergeState = planRecapMergeDeferred || !planRecapMergeLoaded
    ? ({ kind: "none" } as const)
    : planRecapClaimMergeState(devicePlanRecaps, memoryCompletionIds);

  const nightPreferencesDetail = accountNightProfile
    ? `${accountNightProfile.context.budget.charAt(0).toUpperCase()}${accountNightProfile.context.budget.slice(1)} budget${accountNightProfile.context.zeroProof ? ", alcohol-free" : ""}`
    : "Area, time, group and budget";

  return (
    <section className="accountHub" aria-labelledby="account-hub-title">
      <h2 id="account-hub-title">Your account</h2>
      {socialFriendsLaunchEnabled ? <ReferralFollowBack /> : null}
      {/* The account hub is where a freshly onboarded drinker lands, and the
          packs gate themselves on following fewer than three accounts, so this
          is the "after onboarding" beat without putting a form in front of
          arrival. */}
      {socialFriendsLaunchEnabled ? <StarterPacks /> : null}
      {socialFriendsLaunchEnabled ? <FindYourLot /> : null}
      {mergeState.kind !== "none" ? (
        <div className="accountHubMerge" role="group" aria-labelledby="night-profile-merge-title">
          <h3 id="night-profile-merge-title">Bring your night preferences?</h3>
          <p>
            {mergeState.kind === "conflict"
              ? "This device and your account have different night preferences. Nothing changes until you choose."
              : "This device has night preferences that are not on your account yet. Nothing changes until you choose."}
          </p>
          <div className="accountHubActions">
            <Button variant="secondary" type="button" onClick={() => void confirmProfileMerge(mergeState, "bring-device")}>Bring this device</Button>
            <Button variant="secondary" type="button" onClick={() => void confirmProfileMerge(mergeState, "keep-account")}>
              {mergeState.kind === "conflict" ? "Keep account preferences" : "Keep only on this device"}
            </Button>
          </div>
        </div>
      ) : null}
      {planRecapMergeState.kind !== "none" ? (
        <div className="accountHubMerge" role="group" aria-labelledby="plan-recap-merge-title">
          <h3 id="plan-recap-merge-title">Bring tonight&rsquo;s private recap?</h3>
          <p>
            {planRecapMergeState.recaps.length === 1
              ? "This device has a finished-night recap that is not on your account yet. Bringing it saves one private Memory. Nothing is published."
              : `This device has ${planRecapMergeState.recaps.length} finished-night recaps that are not on your account yet. Bringing them saves private Memories. Nothing is published.`}
          </p>
          <div className="accountHubActions">
            <Button variant="secondary" type="button" onClick={() => void confirmPlanRecapClaim(planRecapMergeState, "bring-device")}>
              Bring this device
            </Button>
            <Button variant="secondary" type="button" onClick={() => void confirmPlanRecapClaim(planRecapMergeState, "keep-device")}>
              Keep only on this device
            </Button>
          </div>
        </div>
      ) : null}
      {nightProfileError ? (
        <div className="accountHubMerge accountHubNightProfileError" role="status">
          <p>Your night preferences could not be loaded.</p>
          <div className="accountHubActions">
            <Button
              variant="secondary"
              type="button"
              onClick={() => {
                setNightProfileError(false);
                setAccountLoadNonce((nonce) => nonce + 1);
              }}
            >
              Try again
            </Button>
          </div>
        </div>
      ) : null}
      <section className="accountHubSettings" aria-labelledby="account-settings-title">
        <h2 id="account-settings-title">Settings</h2>
        <div className="accountHubRows">
          <SettingsRow id="your-details" title="Your details" detail="Handle, name, email, password">
            <div className="accountHubGrid">
              {accountAuth ? (
                <AccountHandleEditor
                  key={accountAuth.userId}
                  auth={accountAuth}
                  identityResolved={identityResolved}
                />
              ) : (
                <div>
                  <h3>Your @handle</h3>
                  <p>Sign in again to change your handle.</p>
                  <SignInButton />
                </div>
              )}
              <SetAccountPassword key={`password:${user.id}`} />
              <PrivateIdentityEditor />
              <ChangeEmailCard />
            </div>
          </SettingsRow>
          <SettingsRow id="night-preferences" title="Night preferences" detail={nightPreferencesDetail}>
            <NightProfileControls
              profile={nightProfileDraft ?? DEFAULT_NIGHT_PROFILE_INPUT}
              disabled={!nightProfileLoaded}
              saveMessage={nightProfileSaveMessage}
              saveLabel={
                nightProfileLoaded
                  ? "Save preferences"
                  : nightProfileError
                    ? "Preferences not loaded"
                    : "Loading preferences…"
              }
              onChange={setNightProfileDraft}
              onSave={() => void saveAccountNightProfile()}
            />
          </SettingsRow>
          <SettingsRow id="alerts" title="Alerts" detail="Weekly nudge, plans, cheap pints">
            <div className="accountHubGrid">
              <StepOutNudgePref />
              <PlanPushPref key={`push:${user.id}`} />
              <PriceAlertPref />
            </div>
          </SettingsRow>
          <SettingsRow id="privacy-settings" title="Privacy" detail="New people, blocked accounts, analytics">
            <div className="accountHubGrid">
              <OpenToNewPeoplePref key={user.id} />
              <BlockedAccountsCard />
              <AnalyticsSwitch />
            </div>
          </SettingsRow>
          <SettingsRow id="appearance" title="Appearance" detail="Light or dark">
            <div className="accountHubGrid"><AppearancePref /></div>
          </SettingsRow>
          {socialFriendsLaunchEnabled ? (
            <SettingsRow id="invite-a-mate" title="Invite a mate" detail="Your link and your count">
              <div className="accountHubGrid">
                <ReferralInviteCard
                  status={visibleReferralStatus}
                  busy={visibleReferralBusy}
                  link={visibleReferralLink}
                  notice={visibleReferralNotice}
                  shareSupported={shareSupported}
                  onInvite={() => void inviteMate()}
                  onCopy={() => void copyInviteLink()}
                  onShare={shareInviteLink}
                />
              </div>
            </SettingsRow>
          ) : null}
          <SettingsRow id="your-data" title="Your data" detail="Download it or delete your account">
            <div className="accountHubDataDoors">
              <AccountExportCard />
              <DeleteAccountCard />
            </div>
          </SettingsRow>
        </div>
        <SettingsLinkOpener />
        <FoundingMemberCard />
        <FoundersWallLink />
        <AccountLegalRow />
      </section>
      <NightMemoryStudio key={user.id} userId={user.id} memoriesRevision={memoriesRevision} />
      {message ? <p role="status" className="accountHubMessage">{message}</p> : null}
    </section>
  );
}
