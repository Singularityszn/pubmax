import { publicApiError } from "@/lib/apiError";
import { localBeerBounds } from "@/lib/localBeerCell";
import { log } from "@/lib/log";
import { nearDrink } from "@/lib/nearDrinks";
import { nearDrinkArea } from "@/lib/nearDrinks.server";
import { publicPriceReadLimit } from "@/lib/publicPriceReadLimit";

// The pubs that list one drink in one map area. The browser ranks them, so no request holds a position.
export async function GET(request: Request, { params }: { params: Promise<{ drink: string; cell: string }> }): Promise<Response> {
  const limited = publicPriceReadLimit(request);
  if (limited) return limited;
  const { drink: id, cell } = await params;
  const drink = nearDrink(id);
  if (!drink || !localBeerBounds(cell)) return publicApiError("Choose a listed drink and a map area.", "INVALID_REQUEST", 400);
  try {
    return Response.json(await nearDrinkArea(drink.id, cell), {
      headers: { "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=3600" },
    });
  } catch (error) {
    log("error", "near_drinks.unread", { drink: drink.id, error: error instanceof Error ? error.message : String(error) });
    return publicApiError("Drink prices are unavailable.", "UNAVAILABLE", 503, { retryable: true });
  }
}
