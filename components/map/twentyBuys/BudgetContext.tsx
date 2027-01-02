"use client";

import { createContext, useContext } from "react";
import type { UkBasePub } from "@/lib/ukBasePubs";

export const UnpricedView = createContext(false);
export const BudgetContext = createContext("£20");

/** An active filter must stay reachable so the visitor can clear it. */
export function useShowBudgetControl(active: boolean) {
  return !useContext(UnpricedView) || active;
}

export function useMapBudget() {
  return useContext(BudgetContext);
}

export function mapBudget(pubs: readonly Pick<UkBasePub, "currency">[], arrival?: "EUR"): string {
  if (!pubs.length && arrival) return "€20";
  if (!pubs.some((pub) => pub.currency === "EUR")) return "£20";
  return pubs.every((pub) => pub.currency === "EUR") ? "€20" : "£20 / €20";
}
