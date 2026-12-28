"use client";

import { useId, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowUp, Coffee } from "lucide-react";

import { useMessageInputSize } from "@/components/messages/useMessageInputSize";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { IconButton } from "@/components/ui/icon-button";
import { samePathWithQuery } from "@/lib/appLink";
import { discoveryIntentHref } from "@/lib/discoveryIntent";
import { askHasLine, PAL_ASK_LIMIT, PAL_NIGHT_STARTERS, savedBudgetLine, toggleAskLine } from "@/lib/palNightAsk";
import type { PalUsual } from "./usePalUsual";
import "./palNightAsk.css";

const noSubscription = () => () => {};

/** Send the ask to the chat. Only the person's own Send calls this. */
export function sendPalAsk(text: string): void {
  const ask = text.trim();
  if (!ask || ask.length > PAL_ASK_LIMIT) return;
  // A full load, so a chat already open under the sheet mounts again and
  // sends the ask. A soft push would keep its state and drop the ask.
  window.location.assign(samePathWithQuery("/pal/chat", new URLSearchParams({ ask }).toString()));
}

/** The chips that build the ask. A tap edits the words in the box and sends nothing. */
export function PalNightChoices({ ask, onAsk, usual, onRetry }: {
  ask: string;
  onAsk: (next: string) => void;
  /** The account's confirmed preferences. Left out for a signed-out person. */
  usual?: PalUsual;
  onRetry?: () => void;
}) {
  const usualId = useId();
  const budget = useSyncExternalStore(noSubscription, savedBudgetLine, () => null);
  const choice = (key: string, label: string, line: string) => (
    <Chip
      key={key}
      className="palNightChoice"
      aria-pressed={askHasLine(ask, line)}
      disabled={toggleAskLine(ask, line) === null}
      onClick={() => {
        const next = toggleAskLine(ask, line);
        if (next !== null) onAsk(next);
      }}
    >
      <span>{label}</span>
    </Chip>
  );
  const lines = usual?.status === "ready" ? usual.lines : [];
  return (
    <div className="palNightChoices">
      <div className="palNightChoiceRow">
        <div role="group" aria-label="Add to your night" className="palNightStarters">
          {PAL_NIGHT_STARTERS.map(({ label, line }) => choice(label, label, line))}
        </div>
        <Button asChild variant="secondary" shape="pill" className="palNightCoffee">
          {/* A full load: the map reads its drink and area only then. */}
          <a href={discoveryIntentHref("coffee")}>
            <Coffee size={ICON_SIZE.inline} aria-hidden="true" />
            Meet for coffee in Shoreditch
          </a>
        </Button>
      </div>
      {usual || budget ? (
        <section className="palNightUsual" aria-labelledby={usualId}>
          <h3 id={usualId}>Your usual</h3>
          {budget || lines.length > 0 ? (
            <>
              <p>Tap one to add it.</p>
              <div className="palNightChoiceRow">
                {budget ? choice("budget", budget.replace(/\.$/, ""), budget) : null}
                {lines.map(({ id, label, line }) => choice(id, label, line))}
              </div>
            </>
          ) : null}
          {usual?.status === "loading" ? <p role="status">Getting what you saved…</p> : null}
          {usual?.status === "ready" && lines.length === 0 && !budget ? (
            <p>Nothing saved yet. Pal only remembers what you approve.</p>
          ) : null}
          {usual?.status === "failed" ? (
            <p role="status">
              We couldn&apos;t get what you saved.{" "}
              <button type="button" className="palNightRetry" onClick={onRetry}>Try again</button>
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

/** The box the night is written in, with the caller's own way to send it. */
export function PalNightField({ ask, onAsk, onSend, action, label = "Ask Pal" }: {
  ask: string;
  onAsk: (next: string) => void;
  onSend: () => void;
  /** Left out where the screen's own primary sends the words on. */
  action?: ReactNode;
  label?: string;
}) {
  const resize = useMessageInputSize(ask);
  return (
    <form className="palNightField" onSubmit={(event: FormEvent) => { event.preventDefault(); onSend(); }}>
      <textarea
        ref={resize}
        rows={1}
        aria-label={label}
        value={ask}
        onChange={(event) => onAsk(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey) return;
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }}
        placeholder="Four of us, Soho, 8pm"
        autoComplete="off"
        enterKeyHint="send"
        maxLength={PAL_ASK_LIMIT}
      />
      {action}
    </form>
  );
}

export function PalSendButton({ ask }: { ask: string }) {
  return (
    <IconButton variant="primary" type="submit" aria-label="Send" disabled={!ask.trim()}>
      <ArrowUp size={20} aria-hidden="true" />
    </IconButton>
  );
}
