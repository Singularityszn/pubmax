"use client";

import { createContext } from "react";

export const MapSheetBrowseContext = createContext<(() => void) | null>(null);
export const VenueSheetExpandContext = createContext<(() => void) | null>(null);
