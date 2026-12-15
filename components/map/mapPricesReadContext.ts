import { createContext } from "react";

// The server supplies the same London comparison to loading and search.
export const MapPricesReadContext = createContext<string | null>(null);
