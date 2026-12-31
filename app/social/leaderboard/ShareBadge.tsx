import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowLeft, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { authedActionFetch } from "@/lib/authedFetch";
import type { MatesBoardRow } from "@/lib/matesBoard";
import { boardFaceImage, boardFaces } from "./boardFaces";
import { newMessageClientId } from "@/lib/messageComposer";
import { messageSendPayload } from "@/lib/messageSendAttempt";
import { postMessage } from "@/lib/postMessage";
import type { Badge } from "@/lib/profiles";

async function badgePhoto(id: string) {
  const picture = new Image();
  picture.src = `/brand/board/${id}.svg`;
  await picture.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 720;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No canvas");
  context.fillStyle = "white";
  context.fillRect(0, 0, 720, 720);
  context.drawImage(picture, 40, 40, 640, 640);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.94));
  if (!blob) throw new Error("Could not make badge");
  return new File([blob], "badge.jpg", { type: "image/jpeg" });
}

type Props = {
  item: Badge;
  mates: MatesBoardRow[];
  handle: string;
  owner: string;
  onCancel: () => void;
};

export default function ShareBadge({ item, mates, handle, owner, onCancel }: Props) {
  const [recipient, setRecipient] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempts = useRef(new Map<string, string>());
  const pending = useRef<AbortController | null>(null);
  const router = useRouter();
  const faces = boardFaces(mates);
  useEffect(() => () => pending.current?.abort(), []);

  async function send() {
    if (!recipient || pending.current || !item.earned) return;
    const controller = new AbortController();
    pending.current = controller;
    const signal = AbortSignal.any([readProviderAccountSignal(), controller.signal]);
    setError("");
    setBusy(true);
    try {
      const file = await badgePhoto(item.id);
      if (signal.aborted) return;
      const opened = await authedActionFetch("/api/messages", {
        method: "POST", signal, headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "open", handle, other: recipient }),
      }, { requiresIdentity: true });
      const conversation = await opened.json().catch(() => null);
      if (signal.aborted) return;
      const id = conversation?.conversationId;
      if (!opened.ok || typeof id !== "string" || !id) {
        setError(errorMessageFrom(conversation, "Couldn’t open that chat."));
        return;
      }
      const attachment = { kind: "photo" as const, file };
      const { post } = messageSendPayload({
        conversationId: id, senderId: owner, handle, body: `I earned ${item.label} on PUBMAXX.`, attachment,
      });
      const clientMessageId = attempts.current.get(id) ?? newMessageClientId();
      attempts.current.set(id, clientMessageId);
      const path = `/messages/${encodeURIComponent(id)}`;
      const response = await postMessage(`/api${path}`, { ...post, clientMessageId }, file, signal);
      const result = await response.json().catch(() => null);
      if (signal.aborted) return;
      if (!response.ok) {
        setError(errorMessageFrom(result, "Couldn’t send the badge. Try again."));
        return;
      }
      router.push(`/messages/${encodeURIComponent(id)}`);
    } catch {
      if (!signal.aborted) setError("Couldn’t send the badge. Try again.");
    } finally {
      pending.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  return (
    <div className="badgeActions">
      {error && <p role="alert">{error}</p>}
      {recipient ? (
        <Button type="button" shape="pill" disabled={busy} onClick={() => void send()}>
          <Send size={ICON_SIZE.inline} /> {busy ? "Sending…" : `Send to @${recipient}`}
        </Button>
      ) : (
        <div className="badgeRecipients" aria-label="Choose a friend" role="group">
          {mates.map(mate => <button type="button" key={mate.handle} onClick={() => setRecipient(mate.handle)}>
            <span className="podiumFace" style={{ backgroundImage: boardFaceImage(faces.get(mate.handle)) }} />
            <span>@{mate.handle}</span>
          </button>)}
        </div>
      )}
      <Button type="button" variant="ghost" shape="pill" disabled={busy}
        onClick={() => { setError(""); if (recipient) setRecipient(undefined); else onCancel(); }}>
        <ArrowLeft size={ICON_SIZE.inline} /> {recipient ? "Choose another friend" : "Back to badge"}
      </Button>
    </div>
  );
}
