import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronLeft } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import SiteNav from "@/components/nav/SiteNav";

/** A view of /messages with one job: a way back, its name and its content. */
export default function MessagesSubView({ title, backHref, backLabel, children }: {
  title: string; backHref: Route; backLabel: string; children: ReactNode;
}) {
  return (
    <div className="lp messagesPage">
      <SiteNav />
      <main id="main" className="container messagesSubView">
        <header className="messagesSubViewHead">
          <Link<string> href={backHref} prefetch={false} className="messagesSubViewBack" aria-label={backLabel}>
            <ChevronLeft size={ICON_SIZE.control} aria-hidden="true" />
          </Link>
          <h1>{title}</h1>
        </header>
        {children}
      </main>
    </div>
  );
}
