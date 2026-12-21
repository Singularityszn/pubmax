import { drinkKeywordSpans } from "@/lib/drinkCategoryFromText";

const requestWords = /\b(?:where|what|which|can|could|i|we|get|find|show|me|is|are|the|a|an|some|best|good|top|cheap|cheapest|cheaper|budget|pubs?|bars?|pints?|beers?|drinks?|lagers?|coffees?|teas?|prices?|crawl|for|under|below|around|near|nearby|in|at|by|of|to|on|tonight|today)\b/gi;

export function placeInRequest(place: string) {
  const phrases = /\b(?:(?:hot|soft|any|all|non[ -]alcoholic|alcohol[ -]free|zero[ -]proof) drinks?|tea (?:and|or) coffee|coffee (?:and|or) tea)\b/gi;
  return place.replace(/[£$]\s*\d+(?:\.\d+)?/g, " ").replace(/[?!.]/g, " ").replace(phrases, " ").replace(requestWords, " ").replace(/\s+/g, " ").trim();
}

export function needsNearbyArea(query: string) {
  if (!/\b(?:(?:near|around) me|nearby)\b/i.test(query)) return false;
  const request = query.replace(/(?:(?:less than|up to) )?£\s*\d+(?:\.\d{1,2})?(?: or less)?(?= |[?!.]?$)/gi, " ");
  if (/[£$\d]/.test(request)) return false;
  const words = request.replace(/\b(?:do|does|any|there|that|have|has|with|buy|serves?|serving|sells?|selling|offers?|offering)\b/gi, " ");
  const remaining = placeInRequest(words).toLowerCase();
  if (!remaining) return /\b(?:pubs?|bars?|pints?|beers?|drinks?|coffees?|teas?)\b/i.test(query);
  if (remaining === "hot chocolate") return true;
  return drinkKeywordSpans(remaining).some(({ start, end, category }) =>
    start === 0 && end === remaining.length && (category === "coffee" || category === "soft-drink"));
}
