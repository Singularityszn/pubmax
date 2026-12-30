"use client";

import { createContext } from "react";
import type { Route } from "next";

export const PubVisitContext = createContext<{
  saved: boolean;
  listHref: Route | null;
  busy: boolean;
  message: string | null;
  /** Resolves true when the press saved the pub. */
  press: () => Promise<boolean>;
} | null>(null);
