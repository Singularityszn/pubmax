"use client";

import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowLeft } from "lucide-react";

import { NIGHT_MODE_HASH } from "@/lib/nightCrawl";

/** The way back from the map to check in. */
export function NightMapReturn({ planId }: { planId: string }) {
  return <Link className="mapRecenterBtn" prefetch={false} href={`/plan/${planId}${NIGHT_MODE_HASH}`}>
    <ArrowLeft size={ICON_SIZE.inline} aria-hidden />
    Back to Night mode
  </Link>;
}
