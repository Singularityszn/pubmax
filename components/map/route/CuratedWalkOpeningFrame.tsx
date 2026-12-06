"use client";

import { useEffect, useState, type ReactNode } from "react";

export default function CuratedWalkOpeningFrame({ children }: { children: ReactNode }) {
  const [retired, setRetired] = useState(false);

  useEffect(() => {
    const retireWhenReady = () => {
      if (document.querySelector(".mapSkeleton, .mapLoading")) return;
      observer.disconnect();
      setRetired(true);
    };
    const observer = new MutationObserver(retireWhenReady);
    observer.observe(document.body, { childList: true, subtree: true });
    retireWhenReady();
    return () => observer.disconnect();
  }, []);

  if (retired) return null;
  return <section className="curatedWalkOpening" aria-label="Walk preview">{children}</section>;
}
