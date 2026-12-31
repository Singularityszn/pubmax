import type { Route } from "next";
import Link from "next/link";

import "./socialSectionTabs.css";

export type SocialSection = "feed" | "board" | "list";

const SECTIONS: { id: SocialSection; label: string; href: Route }[] = [
  { id: "feed", label: "Feed", href: "/social" },
  { id: "list", label: "My list", href: "/social/list" },
  { id: "board", label: "Leaderboard", href: "/social/leaderboard" },
];

/** The row across the top of Social. Each tab is its own page, so it is a nav of links. */
export default function SocialSectionTabs({ active }: { active: SocialSection | null }) {
  return (
    <nav className="socialSectionTabs" aria-label="Social">
      {SECTIONS.map((section) => (
        <Link<string>
          key={section.id}
          prefetch={false}
          href={section.href}
          aria-current={section.id === active ? "page" : undefined}
        >
          {section.label}
        </Link>
      ))}
    </nav>
  );
}
