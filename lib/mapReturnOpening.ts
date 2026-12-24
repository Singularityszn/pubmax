import { MAP_OPENS_ON_LONDON_KEY, tabLocationWasAsked, withdrawLondonOpening } from "@/lib/mapLocationExposure";
import { writeMobileMapSession, type MobileMapSessionV1 } from "@/lib/mobileShell";
import { safeLocalStorage, safeStorageGet, safeStorageRemove } from "@/lib/safeStorage";
import { initialFilters, type Filters } from "@/lib/venues";

type Session = Omit<MobileMapSessionV1, "version" | "savedAt">;

/**
 * Whether the next plain /map visit opens as a first visit does: London's own
 * view with no saved filter, area or sheet.
 */
function nextVisitOpensOnLondon(session: Session): boolean {
  return (
    session.cityId === "london" && !session.viewport && !session.nightArea && !session.openSheet &&
    (Object.keys(initialFilters) as (keyof Filters)[]).every(
      // A saved search never comes back (restoredSessionFrame).
      (key) => key === "query" || session.filters[key] === initialFilters[key],
    )
  );
}

const readAnswer = () => safeStorageGet(safeLocalStorage(), MAP_OPENS_ON_LONDON_KEY);
/** The answer this document last saw. A "0" after it means a location request, in this tab or another. */
let lastAnswer = typeof window === "undefined" ? null : readAnswer();
/** A location request ends the answer for this document, because the next visit can open where the reader stands. */
let withdrawn = false;
/** This document's own map opens the next visit on London. Another tab can write the shared answer. */
let ownMapOpensOnLondon = false;

export const thisMapOpensOnLondon = (): boolean => ownMapOpensOnLondon && readAnswer() === "1";

/** Save the map's session, and the answer public/theme-init.js reads before the next visit paints. */
export function saveMapSession(session: Session): void {
  const storage = safeLocalStorage();
  withdrawn ||= tabLocationWasAsked() || (lastAnswer !== "0" && readAnswer() === "0");
  // Every save ends the old answer first, because the answer belongs to the session it came with.
  if (withdrawn) withdrawLondonOpening();
  else safeStorageRemove(storage, MAP_OPENS_ON_LONDON_KEY);
  ownMapOpensOnLondon = writeMobileMapSession(session) && !withdrawn && nextVisitOpensOnLondon(session);
  if (ownMapOpensOnLondon) {
    try { storage?.setItem(MAP_OPENS_ON_LONDON_KEY, "1"); } catch {
      // Without the answer the next visit opens on the loading frame.
    }
  }
  lastAnswer = readAnswer();
}
