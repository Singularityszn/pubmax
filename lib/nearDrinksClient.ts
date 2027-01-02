import { nearDrinkUrl, type NearDrinkArea, type NearDrinkId } from "@/lib/nearDrinks";
import { discardBody } from "@/lib/responseBody";

const READ_LIMIT_MS = 12_000;
const reads = new Map<string, Promise<NearDrinkArea>>();

async function readArea(url: string): Promise<NearDrinkArea> {
  const response = await fetch(url, { signal: AbortSignal.timeout(READ_LIMIT_MS) });
  if (!response.ok) {
    discardBody(response);
    throw new Error(`HTTP ${response.status}`);
  }
  const area = await response.json() as NearDrinkArea;
  if (!Array.isArray(area?.pubs) || !Array.isArray(area.cells)) throw new Error("Unexpected drink prices");
  return area;
}

/** One request for each drink and area. A failed one is dropped, so a retry asks again. */
export function readNearDrinkArea(drink: NearDrinkId, cell: string): Promise<NearDrinkArea> {
  const url = nearDrinkUrl(drink, cell);
  let read = reads.get(url);
  if (!read) {
    read = readArea(url);
    reads.set(url, read);
    read.catch(() => reads.delete(url));
  }
  return read;
}
