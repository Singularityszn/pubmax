"use client";

import { type KeyboardEvent, useSyncExternalStore } from "react";
import { safeLocalStorage } from "@/lib/safeStorage";

const STORAGE_KEY = "pubmaxx_plan_cover_v1";
const COVER_CHANGE_EVENT = "pubmaxx:plan-cover-change";

const COVER_THEMES = [
  { id: "pink", label: "Pink Neon" },
  { id: "emerald", label: "Emerald Tile" },
  { id: "vanilla", label: "Vanilla Linen" },
  { id: "dusk", label: "Velvet Dusk" },
] as const;

const COVER_EMOJIS = ["🍻", "🎂", "🎉", "🔥", "🎸", "🥂"] as const;

type CoverThemeId = (typeof COVER_THEMES)[number]["id"];
type CoverEmoji = (typeof COVER_EMOJIS)[number];

const DEFAULT_SNAPSHOT = JSON.stringify({ theme: "pink", emoji: "🍻" });

function subscribeCover(callback: () => void): () => void {
  const onChange = () => callback();
  window.addEventListener(COVER_CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(COVER_CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function readCoverSnapshot(): string {
  return safeLocalStorage()?.getItem(STORAGE_KEY) ?? DEFAULT_SNAPSHOT;
}

function serverCoverSnapshot(): string {
  return DEFAULT_SNAPSHOT;
}

function parseCover(raw: string): { theme: CoverThemeId; emoji: CoverEmoji } {
  try {
    const parsed = JSON.parse(raw) as { theme?: string; emoji?: string };
    const theme = COVER_THEMES.some((t) => t.id === parsed.theme)
      ? (parsed.theme as CoverThemeId)
      : "pink";
    const emoji = COVER_EMOJIS.includes(parsed.emoji as CoverEmoji)
      ? (parsed.emoji as CoverEmoji)
      : "🍻";
    return { theme, emoji };
  } catch {
    return { theme: "pink", emoji: "🍻" };
  }
}

function writeCover(next: { theme: CoverThemeId; emoji: CoverEmoji }) {
  safeLocalStorage()?.setItem(STORAGE_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(COVER_CHANGE_EVENT));
}

export default function PlanCoverSlot({
  title = "",
  stopCount = 0,
}: {
  title?: string;
  stopCount?: number;
}) {
  const raw = useSyncExternalStore(subscribeCover, readCoverSnapshot, serverCoverSnapshot);
  const { theme, emoji } = parseCover(raw);

  const displayTitle = title.trim() || "Your London pub crawl";
  const metaLine =
    stopCount > 0
      ? `Preview on this device · ${stopCount} ${stopCount === 1 ? "stop" : "stops"}`
      : "Preview on this device";

  function moveRadio(event: KeyboardEvent<HTMLButtonElement>) {
    const radios = Array.from(
      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [],
    );
    const currentIndex = radios.indexOf(event.currentTarget);
    let nextIndex: number;

    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        nextIndex = (currentIndex + 1) % radios.length;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        nextIndex = (currentIndex - 1 + radios.length) % radios.length;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = radios.length - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    radios[nextIndex]?.focus();
    radios[nextIndex]?.click();
  }

  return (
    <div className="planLumaCoverWrap">
      <div className="planLumaCover" data-cover-theme={theme}>
        <div className="planLumaCover__grain" aria-hidden="true" />
        <div className="planLumaCover__top">
          <span className="planLumaCover__pill">
            <span aria-hidden="true">{emoji}</span>
            London crawl invite
          </span>
        </div>

        <div className="planLumaCover__foot">
          <span className="planLumaCover__stamp">
            <span aria-hidden="true">{emoji}</span> {displayTitle}
          </span>
          <span className="planLumaCover__meta">{metaLine}</span>
        </div>
      </div>

      <div className="planLumaCover__controls">
        <div className="planLumaCover__swatches" role="radiogroup" aria-label="Invite card theme">
          {COVER_THEMES.map((item) => {
            const active = item.id === theme;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={active}
                tabIndex={active ? 0 : -1}
                aria-label={item.label}
                className={active ? "planLumaCover__swatch isSelected" : "planLumaCover__swatch"}
                data-swatch={item.id}
                onKeyDown={moveRadio}
                onClick={() => writeCover({ theme: item.id, emoji })}
              />
            );
          })}
        </div>

        <div className="planLumaCover__emojiRow" role="radiogroup" aria-label="Invite mood emoji">
          {COVER_EMOJIS.map((item) => (
            <button
              key={item}
              type="button"
              role="radio"
              aria-checked={item === emoji}
              tabIndex={item === emoji ? 0 : -1}
              aria-label={`Use ${item} stamp`}
              className={item === emoji ? "planLumaCover__emojiBtn isSelected" : "planLumaCover__emojiBtn"}
              onKeyDown={moveRadio}
              onClick={() => writeCover({ theme, emoji: item })}
            >
              {item}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
