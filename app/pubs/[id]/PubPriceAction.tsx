"use client";

import type { Route } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { useLedgerLive } from "@/components/ledger/LedgerLive";
import { LOG_WHAT_YOU_PAID_LABEL } from "@/lib/venuePlanDoor";

export default function PubPriceAction({
  logHref,
  children,
  secondary = false,
}: {
  logHref?: Route;
  children: ReactNode;
  secondary?: boolean;
}) {
  const { state } = useLedgerLive();
  const fresh = state.status === "ready" && state.log.freshDrinkerPrice === true;
  if (secondary) return fresh ? null : children;
  if (!logHref || fresh) return children;
  return <Link<string> href={logHref} prefetch={false}>{LOG_WHAT_YOU_PAID_LABEL}</Link>;
}
