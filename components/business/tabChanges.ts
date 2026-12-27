import { errorMessageFrom } from "@/lib/apiErrorMessage";
import type { BusinessTabs, TabChange } from "@/lib/pubTabs";

export type ShownTab = BusinessTabs["open"][number];
/** One attempt to change a tab. A resend carries the same key, so the pub's database writes it once. */
export type TabAttempt = { key: string; id: string; revision: number; change: TabChange };
/** What the server said, or null when no answer came. */
export type TabAnswer = { status: number; body: unknown } | null;
export type TabTrouble =
  /** Nothing was saved, or no answer came. `again` sends the same attempt, with the same key. */
  | { kind: "failed"; message: string; again: (() => void) | null }
  /** Another phone changed the tab first. The change was not written, and it is never sent again by itself. */
  | { kind: "changed"; tab: ShownTab };

const NOT_SAVED = "That did not save.";
/** The round may be saved. The same attempt again is safe, and a new tap on the drink is not. */
const NO_ANSWER = "We did not hear back. Try again and it counts once.";

/**
 * Sends one phone's changes to its pub's tabs one at a time, in the order they were tapped.
 * `onTab` takes each tab the server sends back.
 */
export function tabChanges({ send, onTab, onTrouble }: {
  send: (attempt: TabAttempt) => Promise<TabAnswer>;
  onTab: (tab: ShownTab) => void;
  onTrouble: (trouble: TabTrouble | null) => void;
}) {
  let last: Promise<unknown> = Promise.resolve();
  /** The newest of each tab, from the screen's reads and from the answers to our own changes. */
  const known = new Map<string, ShownTab>();
  const see = (tab: ShownTab) => { if ((known.get(tab.id)?.revision ?? -1) <= tab.revision) known.set(tab.id, tab); };
  // A tab's turn goes up when a change to it fails or loses. The taps still waiting were made on a tab that is not the one on screen now.
  const turns = new Map<string, number>();
  const turn = (id: string) => turns.get(id) ?? 0;

  async function attempt(sent: TabAttempt): Promise<ShownTab | null> {
    const answer = await send(sent);
    const body = answer?.body as { tab?: ShownTab; details?: { tab?: ShownTab } } | null | undefined;
    if (answer?.status === 200 && body?.tab) {
      see(body.tab);
      onTab(body.tab);
      onTrouble(null);
      return body.tab;
    }
    turns.set(sent.id, turn(sent.id) + 1);
    if (answer?.status === 409 && body?.details?.tab) {
      see(body.details.tab);
      onTab(body.details.tab);
      onTrouble({ kind: "changed", tab: body.details.tab });
      return null;
    }
    // Only a lost or failed answer is worth the same attempt again. The server refused the rest for a reason.
    const lost = !answer || answer.status >= 500 || answer.status === 429;
    onTrouble({ kind: "failed", message: errorMessageFrom(body, lost ? NO_ANSWER : NOT_SAVED), again: lost ? () => { last = last.then(() => attempt(sent)); } : null });
    return null;
  }

  return {
    /** The tabs the screen shows now. */
    see: (tabs: readonly ShownTab[]) => tabs.forEach(see),
    /**
     * `make` reads the tab as it stands when its turn comes, so two quick taps never work from the same count.
     * Answers the tab once it is saved, or null when nothing was written.
     */
    change(id: string, make: (tab: ShownTab) => TabChange | null): Promise<ShownTab | null> {
      const mine = turn(id);
      const next = last.then(() => {
        const tab = known.get(id);
        const change = tab?.status === "open" && turn(id) === mine ? make(tab) : null;
        return tab && change ? attempt({ key: crypto.randomUUID(), id, revision: tab.revision, change }) : null;
      });
      last = next;
      return next;
    },
  };
}
