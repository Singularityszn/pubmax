"use client";

import { createContext } from "react";
import type { BoroughBounds } from "@/lib/queryBoroughBounds";

export const BoroughBoundsContext = createContext<readonly BoroughBounds[]>([]);
