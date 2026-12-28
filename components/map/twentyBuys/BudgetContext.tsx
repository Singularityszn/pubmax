"use client";

import { createContext, useContext } from "react";
import type { UkBasePub } from "@/lib/ukBasePubs";

export const BudgetContext = createContext("£20");

export function useMapBudget() {
  return useContext(BudgetContext);
}

export function mapBudget(pubs: readonly Pick<UkBasePub, "currency">[]): string {
  if (!pubs.some((pub) => pub.currency === "EUR")) return "£20";
  return pubs.every((pub) => pub.currency === "EUR") ? "€20" : "£20 / €20";
}
