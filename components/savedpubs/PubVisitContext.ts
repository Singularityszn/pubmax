"use client";

import { createContext } from "react";
import type { Route } from "next";

export const PubVisitContext = createContext<{
  saved: boolean;
  listHref: Route | null;
  busy: boolean;
  message: string | null;
  press: () => void;
} | null>(null);
