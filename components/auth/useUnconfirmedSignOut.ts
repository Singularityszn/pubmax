"use client";

import { useEffect, useRef } from "react";

import { browserResumePersistence } from "@/lib/authResumePersistence";
import { browserHoldsSession, isSessionStorageKey } from "@/lib/browserSessionStore";
import { finishInterruptedSignOut } from "@/lib/signOutDeparture";
import { signOutUnconfirmed } from "@/lib/signOutMark";
import { subscribeToReconnectRecovery } from "@/lib/useReconnectRecovery";

/**
 * Finishes a sign-out that the server has not confirmed: the page asks again to
 * delete the cookies. While the browser holds a session it leaves them alone:
 * either another tab can still refuse its sign-out, or the save of a new sign-in
 * replaces them. `leave` signs this tab out when another tab has signed out.
 */
export function useUnconfirmedSignOut(leave: () => void): void {
  const leaveNow = useRef(leave);
  useEffect(() => { leaveNow.current = leave; }, [leave]);
  useEffect(() => {
    const finish = () => { if (signOutUnconfirmed() && browserHoldsSession() !== true) void browserResumePersistence.clearCookie(); };
    if (signOutUnconfirmed()) finishInterruptedSignOut();
    finish();
    const onStorage = (event: StorageEvent) => {
      if (isSessionStorageKey(event.key) && event.newValue === null && signOutUnconfirmed()) leaveNow.current();
    };
    window.addEventListener("storage", onStorage);
    const stop = subscribeToReconnectRecovery(finish, { events: ["online", "visible", "focus", "pageshow"] });
    return () => {
      window.removeEventListener("storage", onStorage);
      stop();
    };
  }, []);
}
