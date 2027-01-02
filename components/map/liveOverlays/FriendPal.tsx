import { DEFAULT_MASCOT_SPECIES, pubPalMascotSlugFor, pubPalMascotSrc } from "@/lib/pubPalMascot";
import type { PlanLiveLocationPerson } from "@/lib/planLiveLocation";

const RING_COUNT = 5;

/** The same friend keeps the same ring all night, on every phone. */
function ring(memberId: string): number {
  let hash = 0;
  for (const letter of memberId) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  return hash % RING_COUNT;
}

export function friendFirstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/** One friend as a Pal: their own look when they show it, the standard Pal when they do not. */
export default function FriendPal({ person }: { person: PlanLiveLocationPerson }) {
  const slug = (person.pal && pubPalMascotSlugFor(person.pal)) ?? pubPalMascotSlugFor(DEFAULT_MASCOT_SPECIES)!;
  return (
    <span className="crewLive__pal" data-ring={ring(person.memberId)} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element -- a fixed, pre-sized webp */}
      <img src={pubPalMascotSrc(slug, "avatar", 128, "webp")} alt="" width={40} height={40} draggable={false} />
    </span>
  );
}
