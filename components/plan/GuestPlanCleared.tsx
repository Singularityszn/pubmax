"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { forgetGuestPlanWasCleared, guestPlanWasCleared, subscribeDeviceAccountSession } from "@/lib/deviceAccountIdentity";

import "./planDraftBack.css";

const notCleared = () => false;

/** True for the rest of this visit once a guest's Plan went when an account signed in. */
export function useGuestPlanCleared(): boolean {
  const cleared = useSyncExternalStore(subscribeDeviceAccountSession, guestPlanWasCleared, notCleared);
  const [shown, setShown] = useState(false);
  if (cleared && !shown) setShown(true);
  useEffect(() => { if (shown) forgetGuestPlanWasCleared(); }, [shown]);
  return shown;
}

/** It names nothing from the Plan. It sits inside the planner, because the create sheet covers the page. */
export default function GuestPlanCleared() {
  return <p className="planDraftBack" role="status">We cleared the plan started here before you signed in.</p>;
}
