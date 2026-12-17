import type { CityId } from "@/lib/cities";
import { useEffect, useReducer, useRef, useState } from "react";
import { transitionFairPintSave } from "@/lib/fairPintTransitions";
import type { FairPintDrawn, FairPintSaveState } from "@/lib/fairPint";
import { DEFAULT_PLAN_COMPOSER_TITLE } from "@/lib/plan";
import { isPlanId } from "@/lib/planId";
import { isNativeApp } from "@/lib/nativePlatform";
import { useAuth } from "@/components/auth/authContext";
import { authedActionJson } from "@/lib/authedFetch";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import {
  clearPlanInviteToken,
  ensurePlanInviteToken,
  parsePlanInviteTokenSnapshot,
  planInviteTokenEvent,
  readPlanInviteTokenSnapshot,
  refreshPlanInviteToken,
  watchInviteRotations,
  writePlanInviteToken,
} from "@/lib/planInviteTokenClient";
import { isClassicPlanInviteToken, planInviteShareUrl } from "@/lib/planCrewInviteUrl";
import { writePlanCapability } from "@/lib/planSessionCapability";
import { dismissMapFirstVisitArrival } from "@/lib/mapFirstVisitArrival";
import { recordShare, shareNightObject } from "@/lib/shareSheet";

type CreatedPlan = {
  plan?: { plan?: { id?: unknown; inviteToken?: unknown }; inviteToken?: unknown };
  memberToken?: unknown;
  error?: unknown;
  created?: boolean;
};

export function useFairPintSave(last: FairPintDrawn) {
  const { user, accountRevision } = useAuth();
  const scope = JSON.stringify([last.generated.operationKey, user?.id, accountRevision]);
  const [stored, dispatch] = useReducer(transitionFairPintSave, { phase: "editing", scope, notice: "" });
  const state: FairPintSaveState = stored.scope === scope ? stored : { phase: "editing", scope, notice: "" };
  const attempted = useRef<{
    scope: string;
    payload: ReturnType<typeof import("@/lib/planComposerHandoff").composerCreatePayload>;
  } | null>(null);
  const [attemptedScope, setAttemptedScope] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  const [canShare] = useState(
    () => isNativeApp() || (typeof navigator !== "undefined" && typeof navigator.share === "function"),
  );
  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [scope],
  );
  const planId = state.phase === "locked" ? state.planId : null;
  const rotations = useRef<ReturnType<typeof watchInviteRotations> | null>(null);
  useEffect(() => {
    if (!planId) return;
    const event = planInviteTokenEvent(planId);
    const sync = () => {
      const current = parsePlanInviteTokenSnapshot(readPlanInviteTokenSnapshot(planId));
      if (current.state === "unknown") dispatch({ type: "saved", scope, planId });
      else dispatch({ type: "link", scope, url: planInviteShareUrl(current.token, window.location.href) });
    };
    const watcher = watchInviteRotations(planId, () => { void refreshPlanInviteToken(planId); });
    rotations.current = watcher;
    window.addEventListener(event, sync);
    sync();
    void ensurePlanInviteToken(planId);
    return () => {
      watcher.close();
      rotations.current = null;
      window.removeEventListener(event, sync);
      clearPlanInviteToken(planId);
    };
  }, [planId, scope]);

  async function save(name: string, cityId: CityId) {
    if (pending.current || state.phase !== "editing") return;
    const controller = new AbortController();
    pending.current = controller;
    dispatch({ type: "save", scope });
    const account = readProviderAccountSignal();
    try {
      const { composerCreatePayload } = await import("@/lib/planComposerHandoff");
      if (controller.signal.aborted) return;
      account.throwIfAborted();
      const startTime = last.startIso;
      const payload =
        attempted.current?.scope === scope
          ? attempted.current.payload
          : composerCreatePayload({
              title: DEFAULT_PLAN_COMPOSER_TITLE,
              creatorName: name,
              startTime,
              cityId,
              stops: last.generated.stops,
              groundingProof: last.generated.groundingProof,
              context: last.generated.inferredContext,
            });
      attempted.current = { scope, payload };
      setAttemptedScope(scope);
      const { response, body } = await authedActionJson<CreatedPlan | null>("/api/plans", {
        method: "POST",
        signal: controller.signal,
        headers: { "content-type": "application/json", "idempotency-key": last.generated.operationKey },
        body: JSON.stringify(payload),
      }, { requiresIdentity: true });
      if (controller.signal.aborted) return;
      account.throwIfAborted();
      if ((response.status === 401 || response.status === 403) && typeof body?.error === "string") {
        dispatch({ type: "notice", scope, notice: body.error });
        return;
      }
      const id = body?.plan?.plan?.id;
      if (!response.ok || !isPlanId(id)) throw new Error("Save failed");
      if (typeof body?.memberToken === "string")
        writePlanCapability(id, { token: body.memberToken, collaborationAuthorized: true, role: "host" });
      const token = body?.plan?.inviteToken ?? body?.plan?.plan?.inviteToken;
      if (body?.created !== false && isClassicPlanInviteToken(token)) writePlanInviteToken(id, token);
      else clearPlanInviteToken(id);
      dispatch({ type: "saved", scope, planId: id });
      dismissMapFirstVisitArrival(undefined, Date.now(), true);
    } catch {
      if (!controller.signal.aborted) {
        dispatch({ type: "notice", scope, notice: "Could not save. Your plan is still here. Try again." });
      }
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }
  const url = state.phase === "locked" && state.link.phase === "ready" ? state.link.url : null;
  function share() {
    const isCurrent = rotations.current?.capture();
    if (!url || !isCurrent) return;
    void shareNightObject({
      title: DEFAULT_PLAN_COMPOSER_TITLE,
      text: "Three stops, one pint at each. Join the crew to see the route.",
      url,
      surface: "plan",
    }, { isCurrent }).then((outcome) => {
      if (isCurrent()) dispatch({ type: "share", scope, outcome });
    });
  }
  async function copy() {
    const isCurrent = rotations.current?.capture();
    if (!url || !isCurrent) return;
    try {
      await navigator.clipboard.writeText(url);
      if (!isCurrent()) return;
      recordShare("plan", "copy");
      dispatch({ type: "notice", scope, notice: "Link copied" });
    } catch {
      if (isCurrent()) dispatch({ type: "notice", scope, notice: "Could not copy the link. Try again." });
    }
  }
  return {
    state,
    url,
    canShare,
    nameLocked: attemptedScope === scope,
    save,
    share,
    copy,
    retryLink: () => {
      if (planId) void refreshPlanInviteToken(planId);
    },
  };
}
