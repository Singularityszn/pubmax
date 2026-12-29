import "server-only";

import { createHash } from "node:crypto";
import type { TabLine } from "@/lib/pubTabs";
import { tabSaleKey, type TabLineChange } from "@/lib/tabSales";

export const tabStockLineKey = (line: Pick<TabLine, "field" | "unitPence">) =>
  createHash("md5").update(`${line.field}\u001f${line.unitPence}`).digest("hex").slice(0, 16);

// The key holds the original positions. Quantity is the number still on the
// tab. Products hold the total booked for the original round, in millionths
// of a tenth of a pack. An empty object means nothing was booked.
export type TabRound = { key: string; quantity: number; expected: string[]; recipeMl: Record<string, number>; intended: Record<string, number>; products: Record<string, number> };

const held = new Map<string, Map<string, TabRound>>();

export function changeHeldRounds(tab: string, attempt: string, changes: TabLineChange[], expected: (line: TabLineChange) => Pick<TabRound, "expected" | "recipeMl" | "intended">) {
  const rounds = held.get(tab) ?? new Map<string, TabRound>();
  for (const change of changes) {
    const { was, now } = change;
    const line = tabStockLineKey(change);
    if (now > was) {
      const key = tabSaleKey(tab, line, was + 1, now, attempt);
      rounds.set(key, { key, quantity: now - was, ...expected(change), products: {} });
    } else {
      // Removal still retires the serving if a count suppressed the return.
      for (const round of rounds.values()) {
        if (!round.key.startsWith(`tab:${tab}:${line}:`)) continue;
        const first = Number(round.key.split(":")[3]!.split("-")[0]);
        if (first > now) rounds.delete(round.key);
        else round.quantity = Math.min(round.quantity, now - first + 1);
      }
    }
  }
  if (rounds.size) held.set(tab, rounds);
  else held.delete(tab);
}

export function recordHeldPour(key: string, product: string, tenths: number) {
  const round = held.get(key.split(":")[1]!)?.get(key.split(".")[0]!);
  if (round) round.products[product] = (round.products[product] ?? 0) + Math.round(-tenths * 1e6);
}

export function heldTabRounds(tabs: string[]) {
  return tabs.flatMap((tab) => [...(held.get(tab)?.values() ?? [])]);
}

export function clearHeldRounds() {
  held.clear();
}
