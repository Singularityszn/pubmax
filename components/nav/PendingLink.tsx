"use client";

import Link from "next/link";
import type { ComponentProps } from "react";

import NavPendingIndicator from "@/components/nav/NavPendingIndicator";

export type PendingLinkProps = Omit<ComponentProps<typeof Link>, "prefetch">;

/** A link that shows at once that its page is opening, and downloads nothing before the tap. */
export default function PendingLink({ children, className, ...props }: PendingLinkProps) {
  return (
    <Link<string>
      {...props}
      prefetch={false}
      className={[className, "navPendingLink"].filter(Boolean).join(" ")}
    >
      {children}
      {/* An unnamed link derives its name from its children. Keep the hint decorative there. */}
      <NavPendingIndicator announce={Boolean(props["aria-label"] || props["aria-labelledby"])} />
    </Link>
  );
}
