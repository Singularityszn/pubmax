"use client";

import { useEffect } from "react";

import { browserResumePersistence } from "@/lib/authResumePersistence";
import { signOutUnconfirmed } from "@/lib/signOutMark";
import { subscribeToReconnectRecovery } from "@/lib/useReconnectRecovery";

/** Ask the server again to delete the cookies of a sign-out that it has not confirmed. */
export function useUnconfirmedSignOut(): void {
  useEffect(() => {
    const finish = () => { if (signOutUnconfirmed()) void browserResumePersistence.clearCookie(); };
    finish();
    return subscribeToReconnectRecovery(finish, { events: ["online", "visible", "focus", "pageshow"] });
  }, []);
}
