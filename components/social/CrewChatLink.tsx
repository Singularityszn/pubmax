"use client";

import { useState } from "react";
import { cleanCrewChatLink, CREW_CHAT_LINK_MAX, type CrewChat } from "@/lib/crewChatLink";
import type { SocialCrewPageDTO } from "@/lib/socialCrew";

export default function CrewChatLink({
  crew,
  scope,
  write,
  refresh,
}: {
  crew: Pick<SocialCrewPageDTO, "crewId" | "chat" | "viewer">;
  scope: string;
  write: (path: string, init: { method: string; body: string; prefix: string }) => Promise<unknown>;
  refresh: () => void;
}) {
  const { chat } = crew;
  if (!chat) return null;
  return (
    <CrewChatEditor
      key={`${scope}:${chat.revision}`}
      chat={chat}
      canEdit={crew.viewer.role === "owner"}
      onSave={async (chatLink) => {
        try {
          await write(`/api/social/crews/${encodeURIComponent(crew.crewId)}`, {
            method: "PATCH",
            body: JSON.stringify({ chatLink, expectedChatRevision: chat.revision }),
            prefix: "crew-chat",
          });
        } finally {
          refresh();
        }
      }}
    />
  );
}

function CrewChatEditor({
  chat,
  canEdit,
  onSave,
}: {
  chat: CrewChat;
  canEdit: boolean;
  onSave: (url: string | null) => Promise<void>;
}) {
  const [draft, setDraft] = useState(chat.url ?? "");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");

  async function save(url: string | null) {
    if (saving) return;
    setProblem("");
    setSaving(true);
    try {
      await onSave(url);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not save the chat link.");
    } finally {
      setSaving(false);
    }
  }

  if (!chat.url && !canEdit) return null;

  return (
    <section aria-labelledby="crew-chat-title">
      <h2 id="crew-chat-title" className="crews__title">Group chat</h2>
      {chat.url ? (
        <p>
          <a href={chat.url} target="_blank" rel="noopener noreferrer" className="crewPage__planLink">
            Open group chat
          </a>
          {" · "}{new URL(chat.url).hostname}
        </p>
      ) : null}
      {canEdit ? (
        <form className="crews__form" noValidate onSubmit={(event) => {
          event.preventDefault();
          const url = cleanCrewChatLink(draft);
          if (!url) {
            setProblem("Enter an HTTPS link to your group chat.");
            return;
          }
          void save(url);
        }}>
          <label className="crews__field">
            <span>Link for crew members</span>
            <input
              type="url"
              autoComplete="off"
              disabled={saving}
              maxLength={CREW_CHAT_LINK_MAX}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
          <div className="crews__formActions">
            <button className="crews__button crews__button--primary" type="submit"
              disabled={saving || !draft.trim() || draft === chat.url}>
              Save link
            </button>
            {chat.url ? (
              <button className="crews__button" type="button" disabled={saving} onClick={() => void save(null)}>
                Remove link
              </button>
            ) : null}
          </div>
          {saving ? <p className="crews__muted" role="status">Saving chat link…</p> : null}
          {problem ? <p className="crews__problem" role="alert">{problem}</p> : null}
        </form>
      ) : null}
    </section>
  );
}
