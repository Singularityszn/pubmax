"use client";

import { useId } from "react";

import { useMessageRecipientSearch } from "@/components/messages/useMessageRecipientSearch";
import { splitWithInput, WITH_TAG_MAX } from "@/lib/pintDropWithTags";

import "./withTagField.css";

type Props = {
  value: string;
  onChange: (value: string) => void;
  /** An anonymous drop takes no tags, so the search is not offered. */
  tagsAllowed: boolean;
  /** The subject named in the tag-publication guidance. */
  subject?: "drop" | "diary";
};

const TOKEN_SPLIT = /([,\s]+)/;

/** The token the writer is typing now: the text after the last separator. */
export function currentWithToken(value: string): string {
  const parts = value.split(TOKEN_SPLIT);
  return parts.at(-1) ?? "";
}

/** Replace the token being typed with a picked handle and a separator. */
export function pickWithHandle(value: string, handle: string): string {
  const token = currentWithToken(value);
  const head = value.slice(0, value.length - token.length);
  return `${head}@${handle}, `;
}

export default function WithTagField({ value, onChange, tagsAllowed, subject = "drop" }: Props) {
  const inputId = useId();
  const hintId = useId();
  const listId = useId();
  const search = useMessageRecipientSearch("");
  const token = currentWithToken(value);
  const searching = tagsAllowed && token.startsWith("@") && search.status !== "idle";
  const { handles } = splitWithInput(value);
  const full = handles.length >= WITH_TAG_MAX;

  return (
    <div className="spillTextField withTagField">
      <label className="spillFieldLabel" htmlFor={inputId}>
        With
      </label>
      <input
        id={inputId}
        value={value}
        aria-describedby={hintId}
        aria-controls={searching ? listId : undefined}
        autoComplete="off"
        onChange={(event) => {
          const next = event.target.value;
          onChange(next);
          const nextToken = currentWithToken(next);
          search.changeQuery(tagsAllowed && nextToken.startsWith("@") ? nextToken : "");
        }}
        placeholder="Names, or @ to tag someone on PUBMAXX"
      />
      <p id={hintId} className="withTagHint">
        {!tagsAllowed
          ? "Anonymous drops can't tag anyone. Names still show."
          : subject === "diary"
            ? "Tags appear when you save your diary entry."
            : "Tags appear when you post your drop."}
      </p>
      {searching ? (
        <div id={listId} className="withTagMatches" role="group" aria-label="People on PUBMAXX">
          {search.status === "loading" ? <p role="status">Searching…</p> : null}
          {search.status === "error" ? <p role="status">{search.error}</p> : null}
          {search.status === "ready" && search.matches.length === 0 ? (
            <p role="status">Nobody with that handle yet.</p>
          ) : null}
          {search.matches.map((match) => (
            <button
              key={match.handle}
              type="button"
              className="withTagMatch"
              disabled={full || handles.includes(match.handle)}
              onClick={() => {
                onChange(pickWithHandle(value, match.handle));
                search.changeQuery("");
              }}
            >
              @{match.handle}
              {match.displayName ? <span> {match.displayName}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
      {tagsAllowed && handles.length > 0 ? (
        <p className="withTagHint" role="status">
          {`Tagging ${handles.map((handle) => `@${handle}`).join(", ")}.`}
        </p>
      ) : null}
    </div>
  );
}
