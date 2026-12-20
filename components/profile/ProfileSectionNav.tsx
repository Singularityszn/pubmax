"use client";

import { useEffect, useSyncExternalStore } from "react";

const SECTIONS = [
  { id: "timeline", label: "Moments" },
  { id: "posts", label: "Posts" },
  { id: "passport", label: "Passport" },
  { id: "wanted", label: "Pubs to try" },
  { id: "saved-pubs", label: "Saved" },
  { id: "account-settings", label: "Settings" },
] as const;

function subscribeHash(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
    window.removeEventListener("popstate", onChange);
  };
}

export default function ProfileSectionNav({ showPosts = false }: { showPosts?: boolean }) {
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash, () => "");
  const selected = hash || "#timeline";
  // The profile finishes checking the owner after the browser's first anchor scroll.
  useEffect(() => {
    if (hash !== "#saved-pubs" && hash !== "#wanted") return;
    const frame = window.requestAnimationFrame(() => {
      if (window.location.hash === hash) document.getElementById(hash.slice(1))?.scrollIntoView?.({ block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [hash]);
  return (
    <nav className="youProfileTabs" aria-label="Your profile sections">
      {SECTIONS.filter(({ id }) => id !== "posts" || showPosts).map(({ id, label }) => (
        <a key={id} href={`#${id}`} aria-current={selected === `#${id}` ? "location" : undefined}>
          {label}
        </a>
      ))}
    </nav>
  );
}
