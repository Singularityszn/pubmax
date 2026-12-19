const requestWords = /\b(?:where|what|which|can|could|i|we|get|find|show|me|is|are|the|a|an|some|best|good|top|cheap|cheapest|cheaper|budget|pubs?|bars?|pints?|beers?|drinks?|lagers?|coffees?|teas?|prices?|crawl|for|under|below|around|near|nearby|in|at|by|of|to|on|tonight|today)\b/gi;

export function placeInRequest(place: string) {
  const phrases = /\b(?:(?:hot|soft|any|all|non[ -]alcoholic|alcohol[ -]free|zero[ -]proof) drinks?|tea (?:and|or) coffee|coffee (?:and|or) tea)\b/gi;
  return place.replace(/[£$]\s*\d+(?:\.\d+)?/g, " ").replace(/[?!.]/g, " ").replace(phrases, " ").replace(requestWords, " ").replace(/\s+/g, " ").trim();
}

export function needsNearbyArea(query: string) {
  const request = query.replace(/(?:(?:less than|up to) )?£\s*\d+(?:\.\d{1,2})?(?: or less)?(?= |[?!.]?$)/gi, " ");
  return /\b(?:(?:near|around) me|nearby)\b/i.test(query)
    && /\b(?:pubs?|bars?|pints?|beers?|drinks?|coffees?|teas?)\b/i.test(query)
    && !/[£$\d]/.test(request) && !placeInRequest(request);
}
