import { publicApiError } from "@/lib/apiError";
import { loadCheapestPintPack } from "@/lib/cheapestPintPack.server";
import { CHEAPEST_PINT_PACK_SCOPES, type CheapestPintPackScope } from "@/lib/cheapestPintScope";
import { listEnabledCityIds, parseCityId } from "@/lib/cities";

// The map card's city pack, written once at build for each city and scope and
// served as a file. The data changes only on deploy, so it has no revalidate.
// A read that failed at build answers null, and the card then shows nothing.
export const dynamic = "force-static";
export const dynamicParams = false;

type Params = { city: string; scope: string };

export function generateStaticParams(): Params[] {
  return listEnabledCityIds().flatMap((city) => CHEAPEST_PINT_PACK_SCOPES.map((scope) => ({ city, scope })));
}

export async function GET(_request: Request, { params }: { params: Promise<Params> }): Promise<Response> {
  const { city, scope } = await params;
  const cityId = parseCityId(city);
  const packScope = CHEAPEST_PINT_PACK_SCOPES.find((known): known is CheapestPintPackScope => known === scope);
  if (!cityId || !packScope) return publicApiError("No such price list.", "not_found", 404);
  return Response.json(await loadCheapestPintPack(cityId, packScope));
}
