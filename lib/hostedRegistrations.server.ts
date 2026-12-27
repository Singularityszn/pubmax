import "server-only";
import { randomUUID } from "node:crypto";
import type { Registration, Roster } from "@/lib/hostedRoster";

type Entry = Pick<Roster["parties"][number], "status" | "size">;
type Update = Entry & { reference: string; revision: number };
type Subscription = { update: Update; acknowledged: number };
type Reply = Omit<Registration, "type">;

// A local consumer pulls the latest revision until it acknowledges that revision.
// No guest identifier, entry code or meeting details cross this boundary.
export function localRegistrations(
  authorised: () => boolean,
  read: (actor: string) => Entry | undefined,
  submit: (actor: string, reply: Registration) => string,
) {
  const subscriptions = new Map<string, Subscription>();
  let revoked = false;
  function revoke() {
    revoked = true;
    subscriptions.clear();
  }
  function active() {
    if (!revoked && !authorised()) revoke();
    return !revoked;
  }
  function sync(actor: string, subscription: Subscription) {
    const current = read(actor);
    const { update } = subscription;
    if (!current) return null;
    if (current.size !== update.size || current.status !== update.status) {
      subscription.update = {
        reference: update.reference, revision: update.revision + 1, size: current.size, status: current.status,
      };
    }
    return { ...subscription.update };
  }
  function register(actor: string, expectedRevision: number, reply: Reply) {
    if (!active()) return null;
    const saved = subscriptions.get(actor);
    const before = saved && sync(actor, saved);
    if (expectedRevision !== (before?.revision ?? 0)) {
      return before && expectedRevision === before.revision - 1 && before.size === reply.size ? before : null;
    }
    const { size, standby, answers } = reply;
    const result = submit(actor, { type: "register", size, standby, answers });
    if (result !== "pending" && result !== "confirmed" && result !== "unchanged") return null;
    if (saved) return sync(actor, saved);
    const current = read(actor);
    if (!current) return null;
    const update = { reference: randomUUID(), revision: 1, size: current.size, status: current.status };
    subscriptions.set(actor, { update, acknowledged: 0 });
    return { ...update };
  }
  function delivery() {
    if (!active()) return null;
    for (const [actor, saved] of subscriptions) {
      const update = sync(actor, saved);
      if (update && saved.acknowledged < update.revision) return update;
    }
    return null;
  }
  function receipt({ reference, revision }: Pick<Update, "reference" | "revision">) {
    if (!active()) return false;
    for (const [actor, saved] of subscriptions) {
      if (saved.update.reference !== reference || saved.acknowledged >= revision) continue;
      if (sync(actor, saved)?.revision !== revision) return false;
      saved.acknowledged = revision;
      return true;
    }
    return false;
  }
  function current(actor: string) {
    const saved = subscriptions.get(actor);
    return active() && saved ? sync(actor, saved) : null;
  }
  function restore(actor: string, value: Subscription) {
    subscriptions.set(actor, value);
  }
  return { register, delivery, receipt, revoke, current, restore, saved: (actor: string) => subscriptions.get(actor) };
}
