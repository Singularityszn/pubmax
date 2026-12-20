import Link from "next/link";

import { mapSearchPostcode, mapSearchStreet } from "@/lib/mapSearchIndex";
import { isNonPublicVenue } from "@/lib/venueKindFilters";

import styles from "./PubDirectory.module.css";

type Entry = { id: string; name: string; address?: string; grade?: string };
const byName = new Intl.Collator("en-GB", { numeric: true, sensitivity: "base" });

export default function PubDirectory({ places, area }: { places: readonly Entry[]; area: string }) {
  if (!places.length) return null;
  const rows = places.map(({ id, name, address, grade }) => ({
    id,
    name,
    key: name.replace(/^the\s+/i, ""),
    branch: mapSearchPostcode(address) ?? mapSearchStreet(address, area) ?? (grade ? `Grade ${grade} listed` : undefined),
    restricted: isNonPublicVenue({ id, name }),
  })).sort((a, b) => byName.compare(a.key, b.key) || byName.compare(a.branch ?? "", b.branch ?? ""));
  return (
    <details className={styles.directory}>
      <summary>Find a place by name <span>{rows.length} {rows.length === 1 ? "place" : "places"}</span></summary>
      <ul role="list" aria-label={`Places in and around ${area}, A to Z`}>
        {rows.map(({ id, name, branch, restricted }) => (
          <li key={id}>
            <Link prefetch={false} href={`/pubs/${encodeURIComponent(id)}`}>
              <span>{name}{restricted ? " (restricted entry)" : ""}</span>
              {branch ? <span>{branch}</span> : null}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
