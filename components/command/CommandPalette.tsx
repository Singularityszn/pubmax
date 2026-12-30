"use client";

// The ⌘K palette dialog (feature N1). Mounted only while open (the provider
// conditionally renders it). Its query starts empty. The strict-modal focus
// trap releases inert before restoring the opener when the dialog unmounts.
//
// Accessibility: a combobox-over-listbox pattern. Focus stays on the input
// during arrow navigation. The active row uses aria-activedescendant rather
// than moving DOM focus. Tab stays inside the dialog. Esc closes, ↑/↓ move
// the active row, Enter runs it. Backdrop click closes.
// Entrance motion is gated behind prefers-reduced-motion in the CSS.

import { useCallback, useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";

import { ICON_SIZE } from "@/lib/iconScale";
import { useSocialSurfaceName } from "@/lib/useSocialFriendsLaunch";
import { leaveMapRoute, MAP_ROUTE_ENTRY, mapDoorWithRoute, stayOnMapRoute } from "@/lib/mapRouteDoor";
import { readMapSurfaceHistory } from "@/lib/mapSurfaceHistory";
import { toggleThemeChoice } from "@/lib/useThemeChoice";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { usePublicWallContent } from "@/lib/usePublicWallContent";

import { commands } from "./commands";
import { filterCommands } from "./commandFilter";
import type { Command, CommandContext, CommandGroup } from "./types";

import "./commandPalette.css";

export default function CommandPalette({
  onClose,
  panelRef: providedPanelRef,
}: {
  onClose: () => void;
  panelRef?: RefObject<HTMLDivElement | null>;
}): React.JSX.Element {
  const router = useRouter();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const ownPanelRef = useRef<HTMLDivElement>(null);
  const panelRef = providedPanelRef ?? ownPanelRef;
  useFocusTrap(true, panelRef, "strict-modal");
  const rowRefs = useRef<Record<string, HTMLElement | null>>({});

  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);

  const socialLabel = useSocialSurfaceName();
  const hasPhotos = usePublicWallContent();

  const paletteCommands = useMemo(
    () =>
      commands.filter((command) => command.id !== "nav-wall" || hasPhotos).map((command) =>
        command.id === "nav-social"
          ? { ...command, label: socialLabel }
          : command,
      ),
    [socialLabel, hasPhotos],
  );

  // Filter, then re-group so each section's rows are contiguous under a single
  // header while still honouring the pure filter's ranking within a group.
  const ordered = useMemo(() => {
    const matches = filterCommands(paletteCommands, query);
    const groups: CommandGroup[] = [];
    for (const cmd of matches) if (!groups.includes(cmd.group)) groups.push(cmd.group);
    return groups.flatMap((group) => matches.filter((cmd) => cmd.group === group));
  }, [paletteCommands, query]);

  // Precompute a header flag per row (groups are contiguous, so a header shows
  // only on the first row of each group) — keeps the render branch-free.
  const rows = useMemo(
    () =>
      ordered.map((command, index) => ({
        command,
        header: index === 0 || command.group !== ordered[index - 1]!.group ? command.group : null,
      })),
    [ordered],
  );

  const activeCommand = ordered.find((command) => command.id === activeId) ?? ordered[0];
  if (activeId !== (activeCommand?.id ?? null)) setActiveId(activeCommand?.id ?? null);
  const activeOptionId = activeCommand ? `${listId}-${activeCommand.id}` : undefined;

  // The shared strict-modal owner restores the opener after releasing inert.
  // This effect only moves initial typing focus into the dialog.
  useEffect(() => {
    const raf = requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      cancelAnimationFrame(raf);
    };
  }, []);

  // Keep the active row visible as it moves off-screen (DOM read/scroll only).
  useEffect(() => {
    if (!activeCommand) return;
    rowRefs.current[activeCommand.id]?.scrollIntoView({ block: "nearest" });
  }, [activeCommand]);

  const runCommand = useCallback(
    (command: Command) => {
      const ctx: CommandContext = {
        navigate: (door) => {
          const href = mapDoorWithRoute(door);
          // Planner arrival is read at mount, including when the map is open.
          if (href === "/map?mode=build&plan=1" && window.location.pathname.startsWith("/map")) {
            leaveMapRoute({ name: "A new crawl", go: () => window.location.assign(href) });
            return;
          }
          if (door === "/map" && stayOnMapRoute()) return;
          // Reopening the mounted map's picker must retain its camera and GPS
          // fix. Native history publishes the query to useSearchParams without
          // making a route request that can replace the map's document.
          if (door === "/map?log=1" && window.location.pathname === href.split("?")[0]) {
            const owned = href !== door ? { [MAP_ROUTE_ENTRY]: true } : null;
            // The map takes the request on the entry it is on. The map still writes that
            // address, so Back from the request lands where the address and the map agree.
            if (readMapSurfaceHistory(window.history.state) !== null) {
              const held = { ...window.history.state, ...owned };
              // Next reads __NA as its own write and would not publish the request.
              delete held.__NA;
              // The live address also holds the town and the pub, which the map cannot write back.
              window.history.replaceState(held, "", mapDoorWithRoute(door, window.location.pathname + window.location.search));
            } else {
              window.history.pushState(owned, "", href);
            }
            return;
          }
          router.push<string>(href);
        },
        close: onClose,
        toggleTheme: toggleThemeChoice,
      };
      onClose();
      command.run(ctx);
    },
    [router, onClose],
  );

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      switch (event.key) {
        case "ArrowDown":
        case "ArrowUp": {
          event.preventDefault();
          const offset = event.key === "ArrowDown" ? 1 : -1;
          setActiveId((id) => {
            const index = Math.max(0, ordered.findIndex((command) => command.id === id));
            return ordered[Math.max(0, Math.min(index + offset, ordered.length - 1))]?.id ?? null;
          });
          break;
        }
        case "Home":
          event.preventDefault();
          setActiveId(ordered[0]?.id ?? null);
          break;
        case "End":
          event.preventDefault();
          setActiveId(ordered[ordered.length - 1]?.id ?? null);
          break;
        case "Enter":
          event.preventDefault();
          if (activeCommand) runCommand(activeCommand);
          break;
        case "Escape":
          event.preventDefault();
          onClose();
          break;
        case "Tab":
          // Trap focus: only the input is focusable, so keep it here.
          event.preventDefault();
          break;
        default:
          break;
      }
    },
    [ordered, activeCommand, runCommand, onClose],
  );

  const onBackdropMouseDown = useCallback(
    (event: React.MouseEvent) => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      onClose();
    },
    [onClose],
  );

  return (
    <div className="cmdkBackdrop" role="presentation" onMouseDown={onBackdropMouseDown}>
      <div
        ref={panelRef}
        className="cmdkPanel"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={onKeyDown}
      >
        <div className="cmdkInputRow">
          <Search size={ICON_SIZE.inline} aria-hidden="true" />
          <input
            ref={inputRef}
            className="cmdkInput"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={activeOptionId}
            aria-label="Search commands"
            placeholder="Search commands or jump to a page…"
            value={query}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveId(null);
            }}
          />
          <kbd className="cmdkEscHint" aria-hidden="true">
            Esc
          </kbd>
        </div>

        <ul className="cmdkList" id={listId} role="listbox" aria-label="Commands">
          {rows.length === 0 ? (
            <li className="cmdkEmpty" role="presentation">
              No matches
            </li>
          ) : (
            rows.map(({ command, header }) => {
              const isActive = command.id === activeCommand?.id;
              return (
                <li className="cmdkGroupChunk" key={command.id} role="presentation">
                  {header ? (
                    <div className="cmdkGroupHeader" role="presentation">
                      {header}
                    </div>
                  ) : null}
                  <div
                    ref={(el) => {
                      rowRefs.current[command.id] = el;
                    }}
                    id={`${listId}-${command.id}`}
                    role="option"
                    aria-selected={isActive}
                    className={isActive ? "cmdkRow isActive" : "cmdkRow"}
                    // Keep focus on the input when a row is clicked/hovered.
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseMove={() => setActiveId(command.id)}
                    onClick={() => runCommand(command)}
                  >
                    <span className="cmdkRowLabel">{command.label}</span>
                    {command.hint ? <span className="cmdkRowHint">{command.hint}</span> : null}
                  </div>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}
