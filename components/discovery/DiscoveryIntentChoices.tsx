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
// The map reads its drink and area seed only on a full load.
const MAP_RELOAD_LABELS: Partial<Record<DiscoveryIntent, string>> = {
  drinks: "Drinks, starting with pints",
  coffee: "Coffee in Shoreditch, London",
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
      {mapSearch ? null : (
        <p className="discoveryIntentTagline">Find your drink. Pick your spot.</p>
      )}
      <nav className="discoveryIntentLinks" aria-label="Choose what to find">
        {CHOICES.map((choice) => {
          const href = discoveryIntentHref(choice, cityId);
          const label = LABELS[choice];
          const reloadLabel = mapSearch ? MAP_RELOAD_LABELS[choice] : undefined;

          return (
            <Button key={choice} asChild variant="secondary" shape="pill">
              {reloadLabel ? (
                <a href={href} aria-label={reloadLabel}>
                  {label}
                </a>
              ) : (
                <Link<string> prefetch={false} href={href}>
                  {label}
                </Link>
              )}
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
