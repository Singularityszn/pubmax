import { useSyncExternalStore } from "react";

import { isDesktopApp } from "@/lib/nativePlatform";

const never = () => () => {};

/** False on the server and through hydration, so the first paint matches. */
export function useDesktopApp(): boolean {
  return useSyncExternalStore(never, isDesktopApp, () => false);
}
