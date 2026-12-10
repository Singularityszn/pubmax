"use client";

import { isNativeApp } from "@/lib/nativePlatform";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";
import { useState } from "react";
import { addLinkPath } from "@/lib/addLink";
import { parseAddLinkToken } from "@/lib/addLinkToken";
import { authedActionFetch } from "@/lib/authedFetch";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import AddLinkShare from "./AddLinkShare";

export default function FriendHubInvite({ handle }: { handle: string }) {
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const path = addLinkPath(handle, token);
  if (!path) return null;
  const url = typeof window === "undefined" ? path : new URL(path, isNativeApp() ? PRODUCTION_SITE_ORIGIN : window.location.origin).href;

  async function manageInvite(revokeAll = false) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const response = await authedActionFetch(`/api/profiles/${encodeURIComponent(handle)}/follow`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(revokeAll ? { action: "revoke_all_invites" } : token ? { action: "revoke_invite", token } : { action: "create_invite" }),
      }, { requiresIdentity: true });
      const body = await response.json() as { token?: unknown; error?: unknown };
      if (!response.ok) throw new Error(errorMessageFrom(body, "Could not change your link."));
      if (revokeAll || token) {
        setToken(null);
        setNotice(revokeAll ? "All mutual links revoked. Your ordinary add link still works." : "Mutual link revoked. Your ordinary add link still works.");
      } else {
        const created = parseAddLinkToken(body.token);
        if (!created) throw new Error("Could not create your mutual link. Your ordinary link still works.");
        setToken(created);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not change your link.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p className="findLot__muted">
        {token ? "You agreed to add back people who accept this link. It lasts up to 7 days, for up to 25 people." : "Make a mutual link to agree to add back anyone who accepts it."}
      </p>
      <button className="findLot__ghost" type="button" disabled={busy} onClick={() => void manageInvite()}>
        {busy ? "Changing link…" : token ? "Revoke mutual link" : "Agree and create mutual link"}
      </button>
      <button className="findLot__ghost" type="button" disabled={busy} onClick={() => void manageInvite(true)}>
        Revoke all mutual links
      </button>
      <AddLinkShare url={url} mutual={Boolean(token)} />
      {notice ? <p className="findLot__muted" role="status">{notice}</p> : null}
    </>
  );
}
