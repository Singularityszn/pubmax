"use client";

import { useReducer, useRef } from "react";
import { Button } from "@/components/ui/button";
import { readProviderAccountRevision } from "@/lib/authProviderRevision";
import { MessageOnlineRateLimitError, updateMessageOnline, useMessageOnline } from "@/lib/messageOnlineClient";
import { INITIAL_ONLINE_SETTING, transitionOnlineSetting } from "@/lib/messageOnlineSettingState";

export default function MessageOnlineSetting({ conversationId }: { conversationId?: string }) {
  const online = useMessageOnline();
  const [state, dispatch] = useReducer(transitionOnlineSetting, INITIAL_ONLINE_SETTING);
  const sequence = useRef(0);
  const saving = state.phase === "saving" || state.phase === "retrying";
  const error = state.phase === "error" || state.phase === "retrying" ? state.kind : null;
  const shownError = error === "unknown" && online.available ? null : error;
  if (conversationId || (!online.available && !shownError)) return null;
  return <>
    {saving ? <p role="status">Checking online status…</p> : online.available ? <label><input type="checkbox" checked={online.showOnline} onChange={(event) => {
      const attempt = { id: ++sequence.current, revision: readProviderAccountRevision() };
      dispatch({ type: "save", ...attempt });
      void updateMessageOnline("setting", event.target.checked).then(() => dispatch({ type: "confirmed", ...attempt })).catch((cause: unknown) => dispatch({ type: "failed", kind: cause instanceof MessageOnlineRateLimitError ? "limited" : "unknown", ...attempt }));
    }} /> Show when you&apos;re online</label> : null}
    {shownError ? <>
      <p role="status">{shownError === "limited" ? "That change didn't save. Try again." : "Could not confirm online status. Try again."}</p>
      <Button variant="secondary" disabled={saving} onClick={() => {
        const attempt = { id: ++sequence.current, revision: readProviderAccountRevision() };
        dispatch({ type: "retry", ...attempt });
        void updateMessageOnline("beat").then((confirmed) => dispatch(confirmed ? { type: "confirmed", ...attempt } : { type: "failed", kind: shownError, ...attempt })).catch(() => dispatch({ type: "failed", kind: shownError, ...attempt }));
      }}>Try again</Button>
    </> : null}
  </>;
}
