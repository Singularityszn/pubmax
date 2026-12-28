import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { cleanTabLabel, type BusinessTabs, type RoundPrice, type TabChange } from "@/lib/pubTabs";

export type ShownTab = BusinessTabs["open"][number];
/** One attempt to change a tab. A resend carries the same key, so the pub's database writes it once. */
export type TabAttempt = { key: string; id: string; revision: number; change: TabChange };
/** What the server said, or null when no answer came. */
export type TabAnswer = { status: number; body: unknown } | null;
/** `tab` is the tab as this phone knows it now. */
export type TabTrouble =
  /** Nothing was saved, or no answer came. `again` sends the same attempt, with the same key. */
  | { kind: "failed"; tab: ShownTab; message: string; again: (() => void) | null }
  /** The tab changed first, or is no longer open. The change was not written, and it is never sent again by itself. */
  | { kind: "changed"; tab: ShownTab }
  /**
   * The pub's price for a drink of the round is not the one this phone showed, so the round was not written. `now` is
   * null for a drink the list no longer holds. `add` sends the round at the pub's prices, for the person who agrees
   * to them, and is null when no drink of the round is left to add.
   */
  | { kind: "price"; tab: ShownTab; lines: { field: string; was: number; now: number | null }[]; add: (() => void) | null };
/** The answer to one of this phone's own changes, and when it came. */
export type OwnTab = { tab: ShownTab; at: number };

const NOT_SAVED = "That did not save.";
/** The round may be saved. The same attempt again is safe, and a new tap on the drink is not. */
const NO_ANSWER = "We did not hear back. Try again and it counts once.";
/** A request with no answer after this long is a lost answer. */
const WAIT_MS = 10_000;

/** No answer, or one that says the server could not tell: the change may be saved. */
const lost = (answer: TabAnswer) => !answer || answer.status >= 500 || answer.status === 429;

/** The answer, or null when none came in `waitMs`. The request is given up then, so it cannot hold a later one. */
async function answered(send: (stop: AbortSignal) => Promise<TabAnswer>, waitMs: number): Promise<TabAnswer> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => { stop.abort(); resolve(null); }, waitMs); });
  try {
    return await Promise.race([send(stop.signal).catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The open tabs as this phone knows them. `open` is the last good read and `began` is the moment that read was asked for.
 * A read that began before one of our changes landed can end after it, and a later read can fail. So our own
 * answer wins over a read with an older revision, and a tab of ours that the read does not hold stays until
 * a read that began after our answer leaves it out.
 */
export function openTabs(open: readonly ShownTab[], began: number, mine: Readonly<Record<string, OwnTab>>): ShownTab[] {
  const read = new Set(open.map((tab) => tab.id));
  const newest = open.map((tab) => {
    const ours = mine[tab.id]?.tab;
    return ours && ours.revision > tab.revision ? ours : tab;
  });
  const unread = Object.values(mine).filter((ours) => !read.has(ours.tab.id) && ours.at >= began).map((ours) => ours.tab);
  return [...newest, ...unread].filter((tab) => tab.status === "open");
}

/**
 * Opens a tab for a place. A place keeps one key until the pub answers, so a second press after a lost answer
 * opens one tab. Answers the tab, or what to tell the person, with `lost` when the tab may be open all the same.
 */
export function tabOpening({ send, waitMs = WAIT_MS }: {
  send: (attempt: { key: string; label: string }, stop: AbortSignal) => Promise<TabAnswer>;
  waitMs?: number;
}) {
  let held: { label: string; key: string } | null = null;
  return async function open(typed: string): Promise<{ tab: ShownTab } | { message: string; lost: boolean }> {
    const label = cleanTabLabel(typed);
    if (held?.label !== label) held = { label, key: crypto.randomUUID() };
    const attempt = held;
    const answer = await answered((stop) => send(attempt, stop), waitMs);
    const tab = (answer?.body as { tab?: ShownTab } | null | undefined)?.tab;
    if (answer?.status === 201 && tab) {
      held = null;
      // The lost first send did open it, and it was closed since. The person asks for an open tab: that is a new one.
      return tab.status === "open" ? { tab } : open(typed);
    }
    // A refusal ends the attempt. Only a lost answer keeps the key for the next press.
    if (!lost(answer)) held = null;
    return { message: errorMessageFrom(answer?.body, lost(answer) ? NO_ANSWER : NOT_SAVED), lost: lost(answer) };
  };
}

/**
 * Sends one phone's changes to its pub's tabs. Each tab takes its changes one at a time, in the order they
 * were tapped, and no tab waits for another. `onTab` takes each tab the server sends back.
 */
export function tabChanges({ send, onTab, onTrouble, onSaving = () => {}, waitMs = WAIT_MS }: {
  send: (attempt: TabAttempt, stop: AbortSignal) => Promise<TabAnswer>;
  onTab: (tab: ShownTab) => void;
  /** What went wrong with a tab's last change, or null when a change to it saved. */
  onTrouble: (id: string, trouble: TabTrouble | null) => void;
  /** True while a change to the tab is out or waits its turn. */
  onSaving?: (id: string, saving: boolean) => void;
  waitMs?: number;
}) {
  const last = new Map<string, Promise<unknown>>();
  const out = new Map<string, number>();
  /** The newest of each tab, from the screen's reads and from the answers to our own changes. */
  const known = new Map<string, ShownTab>();
  const see = (tab: ShownTab) => { if ((known.get(tab.id)?.revision ?? -1) <= tab.revision) known.set(tab.id, tab); };
  // A tab's turn goes up when a change to it fails or loses. The taps still waiting were made on a tab that is not the one on screen now.
  const turns = new Map<string, number>();
  const turn = (id: string) => turns.get(id) ?? 0;

  /** Runs `work` after the tab's earlier changes. */
  function queue<T>(id: string, work: () => Promise<T> | T): Promise<T> {
    const count = (by: 1 | -1) => {
      const now = (out.get(id) ?? 0) + by;
      out.set(id, now);
      if (now === (by === 1 ? 1 : 0)) onSaving(id, now > 0);
    };
    count(1);
    const next = (last.get(id) ?? Promise.resolve()).then(work).finally(() => count(-1));
    last.set(id, next);
    return next;
  }

  async function attempt(sent: TabAttempt): Promise<ShownTab | null> {
    const answer = await answered((stop) => send(sent, stop), waitMs);
    const body = answer?.body as { code?: string; tab?: ShownTab; details?: { tab?: ShownTab; prices?: RoundPrice[] } } | null | undefined;
    if (answer?.status === 200 && body?.tab) {
      see(body.tab);
      onTab(body.tab);
      onTrouble(sent.id, null);
      return body.tab;
    }
    turns.set(sent.id, turn(sent.id) + 1);
    if (answer?.status === 409 && body?.details?.tab) {
      see(body.details.tab);
      onTab(body.details.tab);
      onTrouble(sent.id, { kind: "changed", tab: body.details.tab });
      return null;
    }
    const prices = body?.code === "PRICE_CHANGED" ? body.details?.prices : undefined;
    if (answer?.status === 409 && prices && sent.change.type === "add") {
      const now = new Map(prices.map((price) => [price.field, price.unitPence]));
      const round = sent.change.lines;
      // The round again at the pub's prices, without a drink it no longer lists.
      const repriced = round.flatMap((line) => {
        const pence = now.has(line.field) ? now.get(line.field)! : line.unitPence;
        return pence === null ? [] : [{ ...line, unitPence: pence }];
      });
      onTrouble(sent.id, {
        kind: "price",
        tab: known.get(sent.id)!,
        lines: round.filter((line) => now.has(line.field)).map((line) => ({ field: line.field, was: line.unitPence, now: now.get(line.field)! })),
        // The question leaves with the answer, so a second tap cannot add the round twice.
        add: repriced.length > 0 ? () => { onTrouble(sent.id, null); void change(sent.id, () => ({ type: "add", lines: repriced })); } : null,
      });
      return null;
    }
    // Only a lost answer is worth the same attempt again. The server refused the rest for a reason.
    onTrouble(sent.id, {
      kind: "failed",
      tab: known.get(sent.id)!,
      message: errorMessageFrom(body, lost(answer) ? NO_ANSWER : NOT_SAVED),
      again: lost(answer) ? () => void queue(sent.id, () => attempt(sent)) : null,
    });
    return null;
  }

  /**
   * `make` reads the tab as it stands when its turn comes, so two quick taps never work from the same count.
   * Answers the tab once it is saved, or null when nothing was written.
   */
  function change(id: string, make: (tab: ShownTab) => TabChange | null): Promise<ShownTab | null> {
    const mine = turn(id);
    return queue(id, () => {
      const tab = known.get(id);
      const wanted = tab?.status === "open" && turn(id) === mine ? make(tab) : null;
      return tab && wanted ? attempt({ key: crypto.randomUUID(), id, revision: tab.revision, change: wanted }) : null;
    });
  }

  return {
    /** The tabs the screen shows now. */
    see: (tabs: readonly ShownTab[]) => tabs.forEach(see),
    change,
  };
}
