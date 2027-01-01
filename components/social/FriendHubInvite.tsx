"use client";

import { isNativeApp } from "@/lib/nativePlatform";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { useEffect, useReducer, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { initialFriendHubInvite, transitionFriendHubInvite } from "@/lib/friendHubInvite";
import { addLinkPath } from "@/lib/addLink";
import { parseAddLinkToken } from "@/lib/addLinkToken";
import { authedActionFetch, authedFetch } from "@/lib/authedFetch";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { discardBody } from "@/lib/responseBody";
import AddLinkShare from "./AddLinkShare";
import { useRenewableLink } from "./useRenewableLink";
import { Button } from "@/components/ui/button";

export default function FriendHubInvite({ handle, renderLink }: {
  handle: string;
  /** Draws the link above the consent, in place of the share buttons below it. */
  renderLink?: (link: { url: string; mutual: boolean; onShared: () => void }) => ReactNode;
}) {
  const { accountRevision } = useAuth();
  const [state, dispatch] = useReducer(transitionFriendHubInvite, accountRevision, initialFriendHubInvite);
  const [hasActiveLinks, setHasActiveLinks] = useState(false);
  const [checkingLinks, setCheckingLinks] = useState(true);
  const [linkError, setLinkError] = useState("");
  useEffect(() => dispatch({ type: "account_changed", accountRevision }), [accountRevision]);
  async function readActiveLinks(signal?: AbortSignal) {
    const response = await authedFetch(`/api/profiles/${encodeURIComponent(handle)}/follow`, { signal }, { requiresIdentity: true });
    if (!response.ok) {
      discardBody(response);
      throw new Error("Couldn't check your auto-add links.");
    }
    const body = await response.json() as { active?: unknown };
    return body.active === true;
  }
  useEffect(() => {
    const controller = new AbortController();
    void readActiveLinks(controller.signal).then((active) => {
      if (!controller.signal.aborted) setHasActiveLinks(active);
    }).catch(() => {
      if (!controller.signal.aborted) setLinkError("Couldn't check your auto-add links.");
    }).finally(() => {
      if (!controller.signal.aborted) setCheckingLinks(false);
    });
    return () => controller.abort();
  // The parent remounts this surface for each account and handle.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountRevision, handle]);
  const current = state.accountRevision === accountRevision ? state : initialFriendHubInvite(accountRevision);
  const { token } = current;
  const busy = current.phase === "working";
  const renewable = useRenewableLink(token, busy);
  const notice = current.phase === "ready" ? current.notice : "";
  const path = addLinkPath(handle, token);
  if (!path) return null;
  const url = typeof window === "undefined" ? path : new URL(path, isNativeApp() ? PRODUCTION_SITE_ORIGIN : window.location.origin).href;

  async function manageInvite(revokeAll = false, renewal = false) {
    if (busy || checkingLinks) return;
    setLinkError("");
    const requestId = crypto.randomUUID();
    const action = revokeAll ? "revoke_all_invites" : "create_invite";
    dispatch({ type: "start", accountRevision, requestId, action });
    try {
      const response = await authedActionFetch(`/api/profiles/${encodeURIComponent(handle)}/follow`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      }, { requiresIdentity: true });
      const body = await response.json() as { token?: unknown; error?: unknown };
      if (!response.ok) throw new Error(errorMessageFrom(body, "Couldn't change your link. Try again."));
      const created = action === "create_invite" ? parseAddLinkToken(body.token) : null;
      if (action === "create_invite" && !created) throw new Error("Couldn't make an auto-add link. Your normal link still works.");
      setHasActiveLinks(action === "create_invite");
      dispatch({ type: "succeeded", accountRevision, requestId, token: created });
    } catch (error) {
      dispatch({ type: "failed", accountRevision, requestId, message: renewal ? "" : error instanceof Error ? error.message : "Couldn't change your link. Try again." });
    }
  }

  // Each person gets their own link. If a renewal fails, the link on screen still works.
  const onShared = () => { if (renewable(token)) void manageInvite(false, true); };

  return (
    <>
      {renderLink?.({ url, mutual: Boolean(token), onShared })}
      <p className="findLot__muted">
        {token ? "Anyone who accepts this link becomes your friend. It lasts 7 days, for up to 25 people. Each share makes a new link." : "With an auto-add link, you add back anyone who accepts it."}
      </p>
      <div className="findLot__inviteManagement">
        {token ? null : (
          <Button type="button" variant="secondary" disabled={busy || checkingLinks} onClick={() => void manageInvite()}>
            {busy ? "Changing link…" : "Agree and make auto-add link"}
          </Button>
        )}
        {hasActiveLinks ? (
          <Button type="button" variant="ghost" disabled={busy} onClick={() => void manageInvite(true)}>
            Turn off all auto-add links
          </Button>
        ) : null}
      </div>
      {renderLink ? null : <AddLinkShare url={url} mutual={Boolean(token)} onShared={onShared} />}
      {notice ? <p className="findLot__muted" role="status">{notice}</p> : null}
      {linkError ? <p className="findLot__muted" role="status">{linkError}</p> : null}
    </>
  );
}
