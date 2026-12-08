"use client";

import { useEffect, useRef, type ReactNode } from "react";

export default function WalkFrame({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    if (!("IntersectionObserver" in window)) return;
    element.dataset.walkVisible = "false";
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      element.dataset.walkVisible = "true";
      observer.disconnect();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return <div ref={frame} className="invite__thumbFrame">{children}</div>;
}
