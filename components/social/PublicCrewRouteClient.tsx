"use client";

import SocialAccountGate from "@/components/social/SocialAccountGate";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import SiteNav from "@/components/nav/SiteNav";
import PublicCrewPreview, {
  type SharedCrawlPreview,
} from "@/components/social/PublicCrewPreview";
import type { CrawlJoinState } from "@/components/social/CrawlJoinAction";
import CrewDetailClient from "@/app/social/crews/[crewId]/CrewDetailClient";
import {
  STILL_TRUE_DOOR_TTL_MS,
  stillTrueDoorKey,
  stillTrueJoinPending,
  crawlJoinSignInHref,
  socialHandleClaimHref,
} from "@/lib/accountClaimReturnTo";
import { consumeDoorTaken, markDoorTaken, peekDoorTaken } from "@/lib/doorMarker";
import { safeLocalStorage } from "@/lib/safeStorage";
import { isPlanId } from "@/lib/planId";
import { authedActionFetch, authedFetch } from "@/lib/authedFetch";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { trackHostLoopStep } from "@/lib/hostLoopAnalytics";
import { discardBody } from "@/lib/responseBody";
import { parseCrewRead, parseCrewMutation, parsePublicCrewPreview, crewIdempotencyKey } from "@/lib/socialCrewsUi";
import { socialBoundaryCopy } from "@/lib/socialLaunch";
import { useSocialFriendsLaunch } from "@/lib/useSocialFriendsLaunch";
import type {
  SocialCrewPublicPreviewDTO,
  SocialCrewReadDTO,
} from "@/lib/socialCrew";

import "@/components/social/crews.css";

type LoadState = "idle" | "loading" | "ready" | "missing" | "setup_required" | "error";

async function protectedCrewResponse(response: Response): Promise<SocialCrewReadDTO | "missing" | "setup_required"> {
  if (response.status === 404) {
    discardBody(response);
    return "missing";
  }
  if (response.status === 403) {
    const refusal = await response.json().catch(() => null) as { code?: unknown } | null;
    if (refusal?.code === "SOCIAL_ONBOARDING_REQUIRED") return "setup_required";
    throw new Error("Protected crew unavailable");
  }
  if (!response.ok) {
    discardBody(response);
    throw new Error("Protected crew unavailable");
  }
  const read = parseCrewRead(await response.json());
  if (!read) throw new Error("Protected crew malformed");
  return read;
}

function crawlSeatPlanId(crewId: string, linked: string | null): string | null {
  const storage = safeLocalStorage();
  const key = `pubmax:crawl-seat:v1:${crewId.toLowerCase()}`;
  try {
    if (linked) storage?.setItem(key, linked);
    const planId = linked ?? storage?.getItem(key) ?? null;
    return isPlanId(planId) ? planId : null;
  } catch {
    return linked;
  }
}

async function claimCrawlSeat(planId: string): Promise<boolean> {
  try {
    const response = await authedActionFetch(`/api/plans/${planId}/session`, {
      method: "PUT",
      credentials: "same-origin",
    }, { requiresIdentity: true });
    const body = await response.json().catch(() => null) as { claimed?: unknown } | null;
    return response.ok && body?.claimed === true;
  } catch {
    return false;
  }
}

function crewAccessQueries(invitationId: string | null, share: string | null) {
  const shareQuery = share ? `?share=${share}` : "";
  const accessQuery = invitationId ? `?invitation=${invitationId}${share ? `&share=${share}` : ""}` : shareQuery;
  return { shareQuery, accessQuery };
}

function privateCrewReadPending(
  unresolved: boolean,
  signedIn: boolean,
  scopeMatches: boolean,
  state: LoadState,
): boolean {
  return unresolved || (signedIn && (!scopeMatches || state === "idle" || state === "loading"));
}

function accountAnswerPending(
  unresolved: boolean,
  signedIn: boolean,
  identityResolved: boolean,
  identityUnavailable: boolean,
): boolean {
  return unresolved || (signedIn && !identityResolved && !identityUnavailable);
}

function crewAuthScope(
  crewId: string,
  identityKey: string,
  identityResolved: boolean,
): string {
  return `${crewId}:${identityKey}:${identityResolved ? "resolved" : "unresolved"}`;
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <>
      <SiteNav active="social" />
      <main className="crewPage" id="main-content">
        <Link className="crewPage__back" href="/social">
          Back to Social
        </Link>
        {children}
      </main>
    </>
  );
}

function NightShell({ children }: { children: ReactNode }) {
  return (
    <>
      <SiteNav active="social" />
      <main className="crewPage crewPage--night" id="main-content">{children}</main>
    </>
  );
}

function RollbackPreview() {
  return (
    <Shell>
      <section className="crews__notice" role="status">
        <h1>{socialBoundaryCopy("preview", false)}</h1>
      </section>
    </Shell>
  );
}

function MissingCrewNotice() {
  return (
    <Shell>
      <section className="crews__notice" role="status">
        <h1>{"You can't open this group."}</h1>
        <Link className="crews__button" href="/social">Back to Social</Link>
      </section>
    </Shell>
  );
}

function crewJoinReturnQuery(invitationId: string | null, accessQuery: string, share: string | null): string {
  return invitationId ? accessQuery.slice(1) : `there=1${share ? `&share=${share}` : ""}`;
}

function crewAccountKey(accountRevision: number, handle: string | null | undefined): string {
  return `${accountRevision}:${handle ?? ""}`;
}

export default function PublicCrewRouteClient({
  crewId,
  invitationId,
  share = null,
  planId = null,
  reviewing = false,
}: {
  crewId: string;
  invitationId: string | null;
  share?: string | null;
  planId?: string | null;
  /** The host is looking at who has asked to join. */
  reviewing?: boolean;
}) {
  const router = useRouter();
  const { accountRevision, identityResolved, identityUnavailable, handle } = useAuth();
  const { signedIn, signedOut, unresolved } = useViewerSession();
  const canReadPrivate = signedIn && identityResolved && Boolean(handle);
  const friendsLaunchEnabled = useSocialFriendsLaunch();
  const scope = crewAuthScope(crewId, crewAccountKey(accountRevision, handle), identityResolved);
  const apiPath = `/api/social/crews/${encodeURIComponent(crewId)}`;
  const { shareQuery, accessQuery } = crewAccessQueries(invitationId, share);
  const joinReturnQuery = crewJoinReturnQuery(invitationId, accessQuery, share);
  const [publicRevision, setPublicRevision] = useState(0);
  const [privateRevision, setPrivateRevision] = useState(0);
  const [publicState, setPublicState] = useState<LoadState>("idle");
  const [publicPreview, setPublicPreview] = useState<SocialCrewPublicPreviewDTO | SharedCrawlPreview | null>(null);
  const [privateState, setPrivateState] = useState<LoadState>("idle");
  const [privateRead, setPrivateRead] = useState<SocialCrewReadDTO | null>(null);
  const [privateStateScope, setPrivateStateScope] = useState<string | null>(null);
  const [privateReadScope, setPrivateReadScope] = useState<string | null>(null);
  const [joinState, setJoinState] = useState<CrawlJoinState>("none");
  const [joinScope, setJoinScope] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyScope, setBusyScope] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const [problemScope, setProblemScope] = useState<string | null>(null);
  const crewGeneration = useRef(0);
  const autoJoinScope = useRef<string | null>(null);
  const askToJoinRef = useRef<() => Promise<void>>(async () => {});
  const scopeGeneration = useRef(0);
  const scopeRef = useRef(scope);
  const joinKey = useRef<{ scope: string; action: "request" | "cancel"; key: string } | null>(null);
  const seatClaim = useRef<{ scope: string; claimed: Promise<boolean> } | null>(null);

  // A public preview may remain visible through an auth transition, but every
  // private read and join response belongs to one exact crew/account answer.
  // The scope marker also keeps a member response from rendering while the
  // current provider identity is unresolved.
  useEffect(() => {
    scopeRef.current = scope;
    const version = scopeGeneration.current + 1;
    scopeGeneration.current = version;
    joinKey.current = null;
    void Promise.resolve().then(() => {
      if (scopeGeneration.current !== version || scopeRef.current !== scope) return;
      setPrivateRead(null);
      setPrivateState("idle");
      setPrivateStateScope(null);
      setJoinState("none");
      setJoinScope(null);
      setBusy(false);
      setBusyScope(null);
      setProblem("");
      setProblemScope(null);
    });
  }, [scope]);

  useEffect(() => {
    if (!friendsLaunchEnabled) return;
    const generation = crewGeneration.current + 1;
    crewGeneration.current = generation;
    const controller = new AbortController();
    let active = true;
    void Promise.resolve().then(() => {
      if (!active || crewGeneration.current !== generation) return;
      setPublicState("loading");
    });
    authedFetch(`${apiPath}/public${shareQuery}`, {
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
    }, { requiresIdentity: signedIn })
      .then(async (response) => {
        if (response.status === 404) {
          discardBody(response);
          return "missing" as const;
        }
        if (!response.ok) {
          discardBody(response);
          throw new Error("Public crew unavailable");
        }
        const body = await response.json();
        const shared = share && body?.crewId === crewId ? parseCrewRead(body) : null;
        const preview = shared?.kind === "preview" ? { ...shared, crewId } : parsePublicCrewPreview(body);
        if (!preview) throw new Error("Public crew malformed");
        return preview;
      })
      .then((result) => {
        if (!active || crewGeneration.current !== generation) return;
        if (result === "missing") {
          setPublicPreview(null);
          setPublicState("missing");
          return;
        }
        if (result.crewId !== crewId) throw new Error("Public crew identity changed");
        setPublicPreview(result);
        setPublicState("ready");
      })
      .catch((error: unknown) => {
        if (
          !active ||
          crewGeneration.current !== generation ||
          (error instanceof DOMException && error.name === "AbortError")
        ) {
          return;
        }
        setPublicPreview(null);
        setPublicState("error");
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [apiPath, crewId, friendsLaunchEnabled, signedIn, publicRevision, share, shareQuery]);

  useEffect(() => {
    if (!friendsLaunchEnabled) return;
    const generation = scopeGeneration.current;
    if (!canReadPrivate) {
      void Promise.resolve().then(() => {
        if (scopeGeneration.current !== generation || scopeRef.current !== scope) return;
        setPrivateRead(null);
        setPrivateState("idle");
        setPrivateStateScope(scope);
      });
      return;
    }
    const controller = new AbortController();
    let active = true;
    void Promise.resolve().then(() => {
      if (!active || scopeGeneration.current !== generation || scopeRef.current !== scope) {
        return;
      }
      setPrivateState((current) => current === "ready" ? current : "loading");
      setPrivateStateScope(scope);
    });
    authedActionFetch(`${apiPath}${accessQuery}`, {
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
    }, { requiresIdentity: true })
      .then(protectedCrewResponse)
      .then((result) => {
        if (
          !active ||
          scopeGeneration.current !== generation ||
          scopeRef.current !== scope
        ) {
          return;
        }
        if (typeof result === "string") {
          setPrivateRead(null);
          setPrivateState(result);
          setPrivateStateScope(scope);
          setPrivateReadScope(null);
          return;
        }
        setPrivateRead(result);
        setPrivateState("ready");
        setPrivateStateScope(scope);
        setPrivateReadScope(scope);
        if (result.kind === "preview") {
          setJoinState(result.joinRequestState);
          setJoinScope(scope);
        }
      })
      .catch((error: unknown) => {
        if (
          !active ||
          scopeGeneration.current !== generation ||
          scopeRef.current !== scope ||
          (error instanceof DOMException && error.name === "AbortError")
        ) {
          return;
        }
        setPrivateRead(null);
        setPrivateState("error");
        setPrivateStateScope(scope);
        setPrivateReadScope(null);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [accessQuery, accountRevision, apiPath, canReadPrivate, friendsLaunchEnabled, privateRevision, scope]);

  useEffect(() => {
    if (joinScope !== scope || joinState !== "pending") return;
    const refresh = () => setPrivateRevision((revision) => revision + 1);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [joinScope, joinState, scope]);

  async function changeJoinRequest(action: "request" | "cancel"): Promise<void> {
    if (!friendsLaunchEnabled) return;
    const operationScope = scopeRef.current;
    const operationGeneration = scopeGeneration.current;
    const currentPreview = publicPreview?.crewId === crewId ? publicPreview : null;
    if (
      (busy && busyScope === operationScope) ||
      !currentPreview ||
      (action === "request" && (currentPreview.acceptsRequests === false ||
        (privateRead?.kind === "preview" && privateRead.acceptsRequests === false))) ||
      operationScope !== scope
    ) {
      return;
    }
    if (signedOut && action === "request") {
      const href = crawlJoinSignInHref(crewId, joinReturnQuery);
      if (!href) return;
      markDoorTaken(safeLocalStorage(), stillTrueDoorKey(crewId), Date.now());
      router.push<string>(href);
      return;
    }
    if (!signedIn) return;
    setBusy(true);
    setBusyScope(operationScope);
    setProblem("");
    setProblemScope(operationScope);
    try {
      if (!joinKey.current || joinKey.current.scope !== operationScope || joinKey.current.action !== action) {
        joinKey.current = {
          scope: operationScope,
          action,
          key: crewIdempotencyKey(`crew-public-${action}`),
        };
      }
      const response = await authedActionFetch(
        `${apiPath}/join-requests${accessQuery}`,
        {
          method: action === "request" ? "POST" : "DELETE",
          credentials: "same-origin",
          headers: {
            "content-type": "application/json",
            "idempotency-key": joinKey.current.key,
          },
          body: "{}",
        }, { requiresIdentity: true },
      );
      const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      if (!response.ok) throw new Error(errorMessageFrom(body, "Couldn't do that. Try again."));
      if (
        scopeRef.current !== operationScope ||
        scopeGeneration.current !== operationGeneration
      ) {
        return;
      }
      joinKey.current = null;
      if (action === "request") trackHostLoopStep("request", parseCrewMutation(body), currentPreview);
      setJoinState(action === "request" ? "pending" : "none");
      setJoinScope(operationScope);
      if (currentPreview.kind === "public") setPublicRevision((revision) => revision + 1);
    } catch (error) {
      if (
        scopeRef.current !== operationScope ||
        scopeGeneration.current !== operationGeneration
      ) {
        return;
      }
      setProblem(error instanceof Error ? error.message : "Couldn't do that. Try again.");
      setProblemScope(operationScope);
    } finally {
      if (
        scopeRef.current === operationScope &&
        scopeGeneration.current === operationGeneration
      ) {
        setBusy(false);
        setBusyScope(operationScope);
      }
    }
  }

  function askToJoin(): void {
    if (signedIn && identityResolved && !handle) {
      markDoorTaken(safeLocalStorage(), stillTrueDoorKey(crewId), Date.now());
      router.push<string>(socialHandleClaimHref(`/social/crews/${crewId}?${joinReturnQuery}`));
      return;
    }
    void changeJoinRequest("request");
  }

  useEffect(() => {
    askToJoinRef.current = () => changeJoinRequest("request");
  });

  useEffect(() => {
    const seatPlanId = crawlSeatPlanId(crewId, planId);
    if (!signedIn || !friendsLaunchEnabled || seatClaim.current?.scope === scope) return;
    if (!privateRead || privateReadScope !== scope || privateRead.kind !== "preview") return;
    const claimed = seatPlanId ? claimCrawlSeat(seatPlanId) : Promise.resolve(false);
    seatClaim.current = { scope, claimed };
    void claimed.then((taken) => {
      if (taken && scopeRef.current === scope) setPrivateRevision((revision) => revision + 1);
    });
  }, [crewId, friendsLaunchEnabled, planId, privateRead, privateReadScope, scope, signedIn]);

  useEffect(() => {
    if (!signedIn || !friendsLaunchEnabled || invitationId) return;
    const current = publicPreview?.crewId === crewId ? publicPreview : null;
    if (!current || current.acceptsRequests === false || autoJoinScope.current === scope) return;
    if (typeof window === "undefined" || !stillTrueJoinPending(window.location.search)) return;
    if (identityResolved && !handle && peekDoorTaken(safeLocalStorage(), stillTrueDoorKey(crewId), Date.now(), STILL_TRUE_DOOR_TTL_MS)) {
      autoJoinScope.current = scope;
      router.push<string>(socialHandleClaimHref(`${window.location.pathname}${window.location.search}`));
      return;
    }
    if (privateStateScope !== scope || privateState !== "ready") return;
    if (!privateRead || privateReadScope !== scope || privateRead.kind !== "preview") return;
    if (privateRead.joinRequestState !== "none" || privateRead.acceptsRequests === false) return;
    if ((joinScope === scope ? joinState : "none") !== "none") return;
    if (!consumeDoorTaken(safeLocalStorage(), stillTrueDoorKey(crewId), Date.now(), STILL_TRUE_DOOR_TTL_MS)) return;
    autoJoinScope.current = scope;
    const url = new URL(window.location.href);
    url.searchParams.delete("there");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    const seat = seatClaim.current?.scope === scope ? seatClaim.current.claimed : Promise.resolve(false);
    void seat.then((taken) => {
      if (!taken) void askToJoinRef.current();
    });
  }, [
    crewId,
    friendsLaunchEnabled,
    invitationId,
    identityResolved,
    handle,
    joinScope,
    joinState,
    privateRead,
    privateReadScope,
    privateState,
    privateStateScope,
    signedIn,
    publicPreview,
    router,
    scope,
  ]);

  const currentPreview = publicPreview?.crewId === crewId ? publicPreview : null;
  const currentPrivateRead = canReadPrivate && privateReadScope === scope ? privateRead : null;
  const currentPrivateState = canReadPrivate && privateStateScope === scope ? privateState : "idle";
  const currentJoinState = joinScope === scope ? joinState : "none";
  const currentBusy = busyScope === scope && busy;
  const currentProblem = problemScope === scope ? problem : "";
  if (!friendsLaunchEnabled) return <RollbackPreview />;
  const privateReadPending = privateCrewReadPending(
    accountAnswerPending(unresolved, signedIn, identityResolved, identityUnavailable), canReadPrivate, privateStateScope === scope, currentPrivateState,
  );

  // Preserve existing authenticated invitation behaviour even when the same
  // crew also has an account-free public preview. CrewDetailClient owns the
  // invitation accept/decline seam.
  if (currentPrivateRead && invitationId) {
    return <CrewDetailClient crewId={crewId} invitationId={invitationId} reviewing={reviewing} />;
  }

  if (currentPrivateRead?.kind === "member") {
    return <CrewDetailClient crewId={crewId} invitationId={invitationId} reviewing={reviewing} />;
  }

  if (currentPrivateState === "setup_required") {
    return (
      <Shell>
        <section className="crews__notice" role="status">
          <h1>{socialBoundaryCopy("onboarding_required")}</h1>
          <Link className="crews__button" href="/social">Choose a handle</Link>
        </section>
      </Shell>
    );
  }

  if (
    !privateReadPending && currentPreview &&
    (!canReadPrivate || currentPrivateRead?.kind === "preview")
  ) {
    return (
      <NightShell>
        <PublicCrewPreview
          preview={currentPrivateRead?.kind === "preview" && currentPrivateRead.acceptsRequests !== undefined
            ? { ...currentPreview, acceptsRequests: currentPrivateRead.acceptsRequests }
            : currentPreview}
          joinState={currentJoinState}
          busy={currentBusy}
          problem={currentProblem}
          onAskToJoin={askToJoin}
          onCancel={() => void changeJoinRequest("cancel")}
        />
      </NightShell>
    );
  }

  if (
    publicState === "loading" ||
    (!publicPreview && publicState === "idle") ||
    privateReadPending
  ) {
    return (
      <Shell>
        <div className="crews__skeletons" aria-hidden="true">
          <span />
          <span />
        </div>
      </Shell>
    );
  }

  if (currentPrivateRead) {
    return <CrewDetailClient crewId={crewId} invitationId={invitationId} reviewing={reviewing} />;
  }

  if (canReadPrivate ? currentPrivateState !== "missing" : publicState !== "missing") {
    return (
      <Shell>
        <section className="crews__notice" role="alert">
          <h1>Couldn&rsquo;t load this group.</h1>
          <button
            type="button"
            className="crews__button"
            onClick={() => window.location.reload()}
          >
            Try again
          </button>
        </section>
      </Shell>
    );
  }

  return (
    <SocialAccountGate returnTo={`/social/crews/${crewId}${accessQuery}`}>
      <MissingCrewNotice />
    </SocialAccountGate>
  );
}
