"use client";

import { useReducer, useRef } from "react";
import { Button } from "@/components/ui/button";
import { readProviderAccountRevision } from "@/lib/authProviderRevision";
import { MessageOnlineRateLimitError, messageOnlineSettingMatches, updateMessageOnline, useMessageOnline } from "@/lib/messageOnlineClient";
import { INITIAL_ONLINE_SETTING, transitionOnlineSetting } from "@/lib/messageOnlineSettingState";

export default function MessageOnlineSetting({ conversationId }: { conversationId?: string }) {
  const online = useMessageOnline();
  const [state, dispatch] = useReducer(transitionOnlineSetting, INITIAL_ONLINE_SETTING);
  const sequence = useRef(0);
  const requested = useRef(true);
  const saving = state.phase === "saving" || state.phase === "retrying";
  const error = state.phase === "error" || state.phase === "retrying" ? state.kind : null;
  const shownError = error;
  if (conversationId || (!online.available && !shownError)) return null;
  return <>
    {saving ? <p role="status">Checking online status…</p> : online.available ? <><label><input type="checkbox" checked={online.showOnline} onChange={(event) => {
      requested.current = event.target.checked;
      const attempt = { id: ++sequence.current, revision: readProviderAccountRevision() };
      dispatch({ type: "save", ...attempt });
      void updateMessageOnline("setting", requested.current).then((confirmed) => dispatch(confirmed && messageOnlineSettingMatches(requested.current) ? { type: "confirmed", ...attempt } : { type: "failed", kind: confirmed ? "limited" : "unknown", ...attempt })).catch((cause: unknown) => dispatch({ type: "failed", kind: cause instanceof MessageOnlineRateLimitError ? "limited" : "unknown", ...attempt }));
    }} /> Show when you&apos;re online</label><p className="messageAlertsHint">Turn this off and you won&apos;t see when others are online either.</p></> : null}
    {shownError ? <>
      <p role="status">{shownError === "limited" ? "That change didn't save. Try again." : "Could not confirm online status. Try again."}</p>
      <Button variant="secondary" disabled={saving} onClick={() => {
        const attempt = { id: ++sequence.current, revision: readProviderAccountRevision() };
        dispatch({ type: "retry", ...attempt });
        const action = shownError === "limited" ? "setting" : "beat";
        void updateMessageOnline(action, requested.current).then((confirmed) => dispatch(confirmed && messageOnlineSettingMatches(requested.current) ? { type: "confirmed", ...attempt } : { type: "failed", kind: confirmed ? "limited" : "unknown", ...attempt })).catch((cause: unknown) => dispatch({ type: "failed", kind: cause instanceof MessageOnlineRateLimitError ? "limited" : "unknown", ...attempt }));
      }}>Try again</Button>
    </> : null}
  </>;
}
