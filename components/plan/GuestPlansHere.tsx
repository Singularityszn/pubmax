"use client";

import type { Route } from "next";
import Link from "next/link";
import { Fragment } from "react";

import { useGuestPlans } from "@/components/plan/useGuestPlans";

/** The way back to the Plans this browser saved with no account. It shows nothing when the browser holds none. */
export default function GuestPlansHere({ className }: { className?: string }) {
  const plans = useGuestPlans();
  if (!plans.length) return null;
  return (
    <p className={className}>
      {plans.length === 1 ? "Your plan on this browser: " : "Your plans on this browser: "}
      {plans.map((plan, index) => (
        <Fragment key={plan.id}>
          {index ? ", " : null}
          <Link<string> href={`/plan/${plan.id}` as Route} prefetch={false}>{plan.title || "Your plan"}</Link>
        </Fragment>
      ))}
    </p>
  );
}
