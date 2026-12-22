"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** A closed group that opens when the address names something inside it, so a link to that section still lands on it. */
export default function LinkedDetails({ className, summary, children }: { className: string; summary: string; children: ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const open = () => {
      const id = window.location.hash.slice(1);
      const target = id ? document.getElementById(id) : null;
      if (!target || !details.current?.contains(target)) return;
      details.current.open = true;
      target.scrollIntoView();
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
  return <details ref={details} className={className}><summary>{summary}</summary>{children}</details>;
}
