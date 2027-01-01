import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { publicPriceReadLimit } from "@/lib/publicPriceReadLimit";
import { RESTAURANT_ID } from "@/lib/restaurantMenuPrice.mjs";
import {
  RESTAURANT_DRINK_PAGE_SIZE, RESTAURANT_DRINK_QUERY_LENGTH, type RestaurantDrinkPage,
} from "@/lib/restaurantDrinkMenu";
import { isListedMenuRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";

function words(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[’']/g, "");
}

// A sheet reads one restaurant at a time. The public price budget applies to searches and pages too.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const limited = publicPriceReadLimit(request);
  if (limited) return limited;
  const { id } = await params;
  const query = new URL(request.url).searchParams;
  const search = query.get("q") ?? "";
  const page = query.get("page") ?? "1";
  if (!RESTAURANT_ID.test(id) || search.length > RESTAURANT_DRINK_QUERY_LENGTH || !/^[1-9]\d{0,3}$/.test(page) ||
      [...query.keys()].some((key) => key !== "page" && key !== "q") ||
      query.getAll("page").length > 1 || query.getAll("q").length > 1) {
    return publicApiError("Choose one restaurant and one page.", "INVALID_REQUEST", 400);
  }

  const { status, rows } = await ukPriceBundleRowsFor(id);
  if (status !== "ready") {
    return publicApiError("We couldn't load the drinks list. Try again.", "UNAVAILABLE", 503, { retryable: true });
  }
  const terms = words(search.trim()).split(/\s+/).filter(Boolean);
  const choices = rows.filter((row) => row.venueId === id && row.menuOnly && row.restaurantSection && isListedMenuRow(row));
  const matches = terms.length ? choices.filter((row) => {
    const text = words([row.drinkLabel, row.restaurantSection, row.servingSize].join(" "));
    return terms.every((term) => text.includes(term));
  }) : choices;
  const offset = (Number(page) - 1) * RESTAURANT_DRINK_PAGE_SIZE;
  const items = matches.slice(offset, offset + RESTAURANT_DRINK_PAGE_SIZE).map((row) => ({
    name: row.drinkLabel!,
    pricePence: Math.round(row.priceGbp * 100),
    size: row.servingSize === "Not stated" ? null : row.servingSize!,
    section: row.restaurantSection!,
    note: row.restaurantTerms ?? null,
    read: row.observedAt.slice(0, 10),
  }));
  return jsonNoStore({ total: choices.length, matches: matches.length, items } satisfies RestaurantDrinkPage);
}
