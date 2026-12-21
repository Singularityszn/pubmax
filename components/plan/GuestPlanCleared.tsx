"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { forgetGuestPlanWasCleared, guestPlanWasCleared, subscribeDeviceAccountSession } from "@/lib/deviceAccountIdentity";

import "./planDraftBack.css";

const notCleared = () => false;

/** Says once that a guest's Plan went when an account signed in. It names nothing from the Plan. */
export default function GuestPlanCleared() {
  const cleared = useSyncExternalStore(subscribeDeviceAccountSession, guestPlanWasCleared, notCleared);
  const [shown, setShown] = useState(false);
  if (cleared && !shown) setShown(true);
  useEffect(() => { if (shown) forgetGuestPlanWasCleared(); }, [shown]);
  return shown ? <p className="planDraftBack" role="status">We cleared the plan started here before you signed in.</p> : null;
}
