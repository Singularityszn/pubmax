import type { CheapestPintPack, CheapestPintPackScope } from "@/lib/cheapestPintScope";
import type { CityId } from "@/lib/cities";

const packs = new Map<string, Promise<CheapestPintPack | null>>();

export function readCheapestPintPack(cityId: CityId, scope: CheapestPintPackScope): Promise<CheapestPintPack | null> {
  const key = `${cityId}/${scope}`;
  let pending = packs.get(key);
  if (!pending) {
    pending = fetch(`/api/cheapest-pints/${key}`)
      .then((response) => (response.ok ? (response.json() as Promise<CheapestPintPack | null>) : null))
      .catch(() => null);
    void pending.then((pack) => {
      if (!pack) packs.delete(key);
    });
    packs.set(key, pending);
  }
  return pending;
}
