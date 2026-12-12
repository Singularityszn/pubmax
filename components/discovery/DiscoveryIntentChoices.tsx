import Link from "next/link";

import { Button } from "@/components/ui/button";
import type { CityId } from "@/lib/cities";
import {
  discoveryIntentCoverageNote,
  discoveryIntentHref,
  type DiscoveryIntent,
  type DiscoveryIntentSurface,
} from "@/lib/discoveryIntent";

const CHOICES: readonly DiscoveryIntent[] = ["drinks", "coffee", "work-spots"];
const LABELS: Record<DiscoveryIntent, string> = {
  drinks: "Drinks",
  coffee: "Coffee",
  "work-spots": "Work spots",
};

export default function DiscoveryIntentChoices({
  surface,
  cityId = null,
}: {
  surface: DiscoveryIntentSurface;
  cityId?: CityId | null;
}) {
  const mapSearch = surface === "explore-search";

  return (
    <section
      className={`discoveryIntentChoices discoveryIntentChoices--${surface}`}
    >
      <p className="discoveryIntentTagline">Find your drink. Pick your spot.</p>
      <nav className="discoveryIntentLinks" aria-label="Choose what to find">
        {CHOICES.map((choice) => {
          const href = discoveryIntentHref(choice, surface, cityId);
          const label = LABELS[choice];
          const forceMapLoad =
            mapSearch && (choice === "drinks" || choice === "coffee");
          const ariaLabel = forceMapLoad
            ? choice === "drinks"
              ? "Drinks, starting with pints"
              : "Coffee in Shoreditch, London"
            : undefined;
          const link =
            forceMapLoad || choice === "drinks" ? (
              <a href={href} aria-label={ariaLabel}>
                {label}
              </a>
            ) : (
              <Link<string> prefetch={false} href={href}>
                {label}
              </Link>
            );

          return (
            <Button
              key={choice}
              asChild
              variant="secondary"
              size="large"
              shape="pill"
            >
              {link}
            </Button>
          );
        })}
      </nav>
      <p className="discoveryIntentCoverage">
        {discoveryIntentCoverageNote(mapSearch ? cityId : null)}
      </p>
    </section>
  );
}
