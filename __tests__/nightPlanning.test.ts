import { describe, expect, it } from "vitest";

import { DESCRIBE_FIRST_CHIPS } from "@/components/plan/PlanDescribeFirst";
import { cleanNightContext, cleanNightContextPatch, inferNightContext } from "@/lib/nightPlanning";

/** Fixed London afternoon so default daypart cannot mask missing occasion words. */
const AFTERNOON = new Date("2026-08-07T13:00:00.000Z");
/** Fixed London evening so daytime chip language must win over the clock default. */
const EVENING = new Date("2026-08-07T19:30:00.000Z");

describe("inferNightContext", () => {
  it.each([
    ["Cheap pints in Soho for 3", "piccadilly-soho", "soho"],
    ["Cheap pints in Piccadilly for 3", "piccadilly-soho", "piccadilly"],
    ["Cheap pints in Piccadilly and Soho for 3", "piccadilly-soho", undefined],
    ["Pints in the City of London", "bermondsey-london-bridge", "city-of-london"],
    ["Drinks around the Square Mile", "bermondsey-london-bridge", "city-of-london"],
    ["Pints at London Bridge", "bermondsey-london-bridge", undefined],
    ["Pints in London", null, undefined],
    ["Pints in the city of Londonderry", null, undefined],
    ["Cheap pints in Camden for 3", "camden", undefined],
    ["Cheap pints for 3", null, undefined],
  ])("infers the area and its optional focus from %s", (query, nightArea, areaFocus) => {
    const { context } = inferNightContext(query, EVENING);
    expect(context.nightArea).toBe(nightArea);
    expect(context.areaFocus).toBe(areaFocus);
  });

  it.each([
    ["cheap wine in Soho for 2", "wine"],
    ["cocktails in Soho for 2", "cocktail"],
    ["whisky in Soho for 2", "whisky"],
    ["cheap pints in Soho for 2", "beer"],
    ["drinks in Soho for 2", null],
    ["alcohol-free drinks in Soho for 2", null],
    ["cheap pints on Rye Lane in Peckham for four, under £24 each", "beer"],
    ["cheap pints in Peckham on Rye Lane under £30 each", "beer"],
    ["Start at the Rose and Crown, cheap pints in Clapham under £20 each", "beer"],
    ["pints near the Punch Bowl in Mayfair", "beer"],
    ["cheap pints in Soho, start at the Gin Palace", "beer"],
    ["drinks at the Gin Palace in Soho", null],
    ["cocktail menu for my mate while I am on pints", "beer"],
    ["no cocktails, just cheap pints in Soho", "beer"],
    ["pints and cocktails in Soho", "other"],
    ["I want lager and wine in Camden", "other"],
    ["I want lager, wine and cocktails in Camden", "other"],
    ["I want lime cordial and soda and a pint for my mate", "soft-drink"],
    ["A glass of wine instead of a pint of apple and blackcurrant squash", "wine"],
    ["I want a pint, my friend also wants coffee", "beer"],
    ['No "Guinness 0", just pints', "beer"],
    ["I'll have a pint then a cup of tea", "other"],
    ["I want a pint in Camden and a cup of tea in Soho", "other"],
    ["I want a pint, not half a pint of lemonade in Camden", "beer"],
    ["I want lager, not a coffee with milk in Camden", "beer"],
    ["I want a pint, not a hot chocolate with milk in Camden", "beer"],
    ["Pints in Camden and the Wine Bar in Soho", "beer"],
    ["I want lager, my mate wants coffee in Camden and a soft drink", "beer"],
    ["Pints in Camden or the Wine Bar in Soho", "beer"],
    ["Pints near Camden or The Lucky Saint in London", "beer"],
    ["Pints near Camden or a wine bar, no wine", "beer"],
    ["Pints in Camden and the Gin and Tonic pub in Soho", "beer"],
    ["Pints in London and a tea for my mate", "beer"],
    ["Pints near The Black Cap in Camden and a tea for my mate", "beer"],
    ["I want a pint, not a coffee with oat milk in Camden", "beer"],
    ["Pints at a pub in Camden and tea", "other"],
    ["Pints near Kings Cross and tea", "other"],
    ["Pints at Camden Market and tea", "other"],
    ["Pints in Camden plus a coffee", "other"],
    ["A pint in Camden and a vodka and Coke", "other"],
    ["A pint in Camden and tea", "other"],
    ["Pints in Camden and a tea for my mate", "beer"],
    ["Pints near the Gin and Tonic in Camden", "beer"],
    ["A glass of wine in Soho & two pints in Camden", "other"],
    ["I want pints in Camden, my friends are sober so they want Guinness Zero", "beer"],
    ["I want a pint and a vodka and Pepsi for my mate", "beer"],
    ["Pints instead of vodka and Pepsi in Camden", "beer"],
    ["I want pints in Camden, my mate is sober so will have Guinness Zero", "beer"],
    ["Guinness 0 miles from Camden", "beer"],
    ["Wine and Heineken in Camden", "other"],
    ["Tea and pints in Camden", "other"],
    ["Pints plus water in Camden", "other"],
    ["I want lager, I'll have water too", "other"],
    ["I want wine and cocktails and pints for my mate in Camden", "other"],
    ["I want rum and ginger beer and pints for my mate", "other"],
    ["My friend wants pints and rum and ginger beer for me", "other"],
    ["I want pints and rum and ginger ale for my mate", "beer"],
    ["Pints near The Lucky Saint in Camden", "beer"],
    ["Pints instead of a pint of Lucky Saint", "beer"],
    ["I'll have pints because my friend is sober", "beer"],
    ["cocktails in Soho somewhere with a beer garden", "cocktail"],
    ["Clapham pubs near The Wine Bar under £30 each", null],
    ["Clapham pubs near Gin and Juice under £30 each", null],
    ["I am drinking wine and my mate wants pints in Soho", "wine"],
    ["pints for my mate, I'm on the wine in Soho", "wine"],
    ["I want pints in Camden, my mate wants Guinness Zero", "beer"],
    ["I want pints in Camden, my mate wants 0% beer", "beer"],
    ["I want pints in Camden, my friend wants zero alcohol lager", "beer"],
    ["Guinness Zero for my mate, I'll be drinking pints in Camden", "beer"],
    ["Guinness Zero for my mate and I want pints in Camden", "beer"],
    ["Guinness Zero for my mate and I'll have pints in Camden", "beer"],
    ["Tea for my friends and pints for me in Camden", "beer"],
    ["My friends want tea and I'm having pints in Camden", "beer"],
    ["Wine for my wife and me in Camden", "wine"],
    ["No Guinness Zero for me, I want pints in Camden", "beer"],
    ["root beer in Soho under £30 each", "soft-drink"],
    ["ginger ale in Camden", "soft-drink"],
    ["a pint of orange juice in Camden", "soft-drink"],
    ["a pint of ginger beer in Camden", "soft-drink"],
    ["a pint of lemonade in Camden", "soft-drink"],
    ["Where in Camden can I get a pint of lemonade?", "soft-drink"],
    ["a pint of lime and soda in Camden", "soft-drink"],
    ["a pint of blackcurrant and soda in Camden", "soft-drink"],
    ["a pint of orange and lemonade in Camden", "soft-drink"],
    ["I want a pint of lime cordial & soda and pints for my mate in Camden", "soft-drink"],
    ["A pint of apple and blackcurrant squash in Camden", "soft-drink"],
    ["I want a pint of lager instead of a pint of apple and blackcurrant squash in Camden", "beer"],
    ["a pint of lager and a coffee in Camden", "other"],
    ["a pint of coffee in Camden", "coffee"],
    ["a pint of Doom Bar with coffee in Camden", "other"],
    ["I want pints and a cold brew in Camden", "other"],
    ["A cold brew stout in Camden", "beer"],
    ["Pints and coffee in Camden", "other"],
    ["Pints with a view of the water in Camden", "beer"],
    ["A pint for me, coffee or lemonade for my mate", "beer"],
    ["I want lime and soda and pints for my mate in Camden", "soft-drink"],
    ["I want a pint of lime & soda and a pint for my mate", "soft-drink"],
    ["I want a pint then my friend wants Guinness Zero in Camden", "beer"],
    ["I want a pint then my friend can only drink Guinness Zero in Camden", "beer"],
    ["I want a pint because my friend can only drink Guinness Zero in Camden", "beer"],
    ["My friend wants Guinness Zero followed by I want lager in Camden", "beer"],
    ["I don’t drink alcoholic cider, I want a pint of lager in Camden", "beer"],
    ["Neither of us drinks alcoholic wine, we want lager in Camden", "beer"],
    ["A pint of bitter for me and a tea for my wife", "beer"],
    ["I want pints instead of beer without alcohol", "beer"],
    ["A pint of lager instead of a pint of Guinness Zero", "beer"],
    ["A pint of lager instead of a pint of non-alcoholic cider", "beer"],
    ["Pints instead of a pint of cold Guinness Zero", "beer"],
    ["I'll have pints, my mate is not drinking", "beer"],
    ["My friends aren't drinking and a pint for me in Camden", "beer"],
    ["Neither of us drinks wine, pints in Camden", "beer"],
    ["Neither my mate nor I drink wine, pints in Camden", "beer"],
    ["Neither of us wants wine, pints in Camden", "beer"],
    ["My friend doesn't want alcohol and I want a pint in Camden", "beer"],
    ["My mate is sober and I'll have pints", "beer"],
    ["My mate is sober and wants an alcohol-free beer and a pint for me", "beer"],
    ["My friend is sober and a vodka and tonic for me in Camden, under £30 each", "vodka"],
    ["My mate is not drinking and vodka and cranberry for me", "vodka"],
    ["My friend wants wine and a beer and a vodka for me in Camden", "vodka"],
    ["I'll have vodka and coke, my mate is not drinking in Camden, under £30 each", "other"],
    ["Rum and lemonade for me and my mate is sober in Camden", "other"],
    ["Wine and cocktails in Camden", "other"],
    ["Pints instead of Thatchers Zero or Guinness AF", "beer"],
    ["A pint of lemonade instead of lager", "soft-drink"],
    ["A pint of lemonade instead of a pint of iced coffee", "soft-drink"],
    ["A pint of lemonade instead of a glass of wine", "soft-drink"],
    ["A pint of lemonade instead of a glass of white wine", "soft-drink"],
    ["A pint of lager rather than a glass of red wine", "beer"],
    ["A pint of lager instead of a pint of lime and soda", "beer"],
    ["I want pints and my mate would like a Guinness Zero", "beer"],
    ["I’ll have a pint and my mate will be on Guinness Zero", "beer"],
    ["I want pints instead of Guinness Zero", "beer"],
    ["I want pints instead of Heineken Zero", "beer"],
    ["Pints in Camden instead of Heineken 0.0%", "beer"],
    ["A pint of lager at 5.0% ABV", "beer"],
    ["Pints rather than Guinness Zero or Heineken Zero", "beer"],
    ["Guinness 0.0% discount", "beer"],
    ["Guinness 0,00 % off", "beer"],
    ["Tea for my friends in Camden and pints for me", "beer"],
    ["My mate will have Guinness Zero and I'll have pints", "beer"],
    ["A pint of iced coffee in Camden", "coffee"],
    ["a Long Island iced tea in Camden", "cocktail"],
    ["a pint by Tea House Yard in Soho", "beer"],
    ["a glass of red in Soho under £30 each", "wine"],
    ["cheap rosé in Soho under £12 each", "wine"],
    ["martinis in Soho", "gin"],
    ["espresso martinis in Soho", "vodka"],
    ["mojitos in Soho", "rum"],
    ["tequila in Shoreditch", "shot"],
    ["cheap cava in Soho", "wine"],
    ["porter and pilsner in Soho", "beer"],
    ["gin and tonic in Soho", "gin"],
    ["whisky sour in Soho", "whisky"],
    ["worth a shot, cheap pints in Soho", "beer"],
    ["I want a shot in Soho under £30 each", "shot"],
    ["In Soho I fancy wine under £30 each", "wine"],
    ["No gin or wine, cheap cocktails in Soho under £30 each", "cocktail"],
    ["no cocktails just cheap pints in Soho", "beer"],
    ["pubs in Soho serving wine under £30 each", "wine"],
    ["a night in Soho drinking cocktails under £30 each", "cocktail"],
    ["no frills or fuss wine night in Soho under £30 each", "wine"],
    ["pubs in Soho that do cocktails under £15 each", "cocktail"],
    ["somewhere in Shoreditch doing cocktails", "cocktail"],
    ["on a wine crawl in Soho under £30", "wine"],
    ["Soho on the wine under £30 each", "wine"],
    ["no beer or cider, wine in Soho", "wine"],
    ["no red or white wine, cocktails in Soho under £30", "cocktail"],
    ["no red or white wine, just cocktails in Soho under £30 each", "cocktail"],
    ["not beer or white wine, cocktails in Soho", "cocktail"],
    ["no lager or pale ale, cocktails in Soho under £30 each", "cocktail"],
    ["No gin or red wine, cheap pints in Soho under £30 each", "beer"],
    ["no coffee or ginger beer, wine night in Soho under £30 each", "wine"],
    ["no gin or gin and tonic, wine night in Soho under £30 each", "wine"],
    ["cheap cocktails on the Wine Bar terrace in Soho under £30 each", "cocktail"],
    ["pints on Cocktail Alley in Soho", "beer"],
    ["cheap pints on the Wine Bar terrace", "beer"],
    ["I'm on Guinness in Soho", "beer"],
    ["no bitter or lager, just cocktails in Soho under £30 each", "cocktail"],
    ["no bitter or lager, cocktails in Soho", "cocktail"],
    ["no port or wine, cocktails in Soho", "cocktail"],
    ["no port or wine in Soho under £30", null],
    ["no sours or cocktails, pints in Soho", "beer"],
    ["a night on the Prosecco in Soho under £30 each", "wine"],
    ["out on the Aperol in Soho under £30 each", "cocktail"],
    ["Soho on Aperol under £30 each", "cocktail"],
    ["on Saturday Negronis in Soho under £30 each", "gin"],
    ["Soho on cocktails then Covent Garden under £15 each", "cocktail"],
    ["a night on wine all the way under £30 each", "wine"],
    ["Soho on wine then Borough Market under £30", "wine"],
    ["on cocktails round Soho Square under £15 each", "cocktail"],
    ["on wine till the Crown and Anchor under £30 each", "wine"],
    ["on prosecco till the crown under £30", "wine"],
    ["out on wine down Brick Lane under £30 each", "wine"],
    ["on cocktails up Carnaby Street under £15 each", "cocktail"],
  ] as const)("retains the requested drink category in %s", (query, category) => {
    const { context } = inferNightContext(query, EVENING);
    expect(context.drinkCategory).toBe(category);
  });

  it("keeps a drink chosen instead of a beer separate from a food allergy", () => {
    const { context } = inferNightContext("Allergic to nuts, milk instead of beer in Camden", EVENING);
    expect(context).toMatchObject({ foodNeeds: ["allergy"], drinkCategory: null, zeroProof: true });
  });

  it("keeps a named allergen when the reader excludes a different one", () => {
    const { context } = inferNightContext("Allergic to nuts and milk not wheat, pints in Soho", EVENING);
    expect(context).toMatchObject({ foodNeeds: ["allergy", "milk-free"], drinkCategory: "beer", zeroProof: false });
  });

  it("cleans a selected drink category without changing legacy contexts", () => {
    const legacy = inferNightContext("drinks in Soho", EVENING).context;
    const withoutCategory = { ...legacy };
    delete withoutCategory.drinkCategory;
    expect(cleanNightContext(withoutCategory)?.drinkCategory).toBeNull();
    expect(cleanNightContextPatch({ drinkCategory: "wine" })).toMatchObject({ drinkCategory: "wine" });
    expect(cleanNightContext({ ...legacy, drinkCategory: "not-a-drink" })?.drinkCategory).toBeNull();
    expect(cleanNightContext({ ...legacy, drinkServing: "500ml" })).toBeNull();
    expect(cleanNightContextPatch({ drinkCategory: "beer", drinkServing: "500ml" })).toBeNull();
    expect(cleanNightContextPatch({ drinkServing: null })).toEqual({ drinkServing: null });
  });

  it("turns a natural-language night into editable, explained context", () => {
    const result = inferNightContext("Four of us after work in Clapham, cheap, lively, kebab after");

    expect(result.context).toMatchObject({
      nightArea: "clapham",
      daypart: "after_work",
      partyType: "friends",
      groupSize: 4,
      budget: "value",
      atmosphere: ["lively"],
      foodNeeds: ["kebab"],
      wetherspoonsPreferred: false,
    });
    expect(result.reasons).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "nightArea", evidence: "Clapham" }),
      expect.objectContaining({ field: "groupSize", evidence: "Four" }),
    ]));
  });

  it("uses London time for an omitted daypart and never invents a Home Area", () => {
    const result = inferNightContext("A quiet solo night in Barnes", new Date("2026-07-13T13:00:00.000Z"));
    expect(result.context).toMatchObject({ nightArea: "barnes", daypart: "daytime", partyType: "solo", wetherspoonsPreferred: false });
    expect(result.context).not.toHaveProperty("homeArea");
  });

  it("keeps the small hours past midnight as late_night instead of the next day's daytime", () => {
    const result = inferNightContext("A quiet solo night in Barnes", new Date("2026-01-13T02:00:00.000Z"));
    expect(result.context.daypart).toBe("late_night");
  });

  it("treats 11pm London time as get_home, not daytime", () => {
    const result = inferNightContext("A quiet solo night in Barnes", new Date("2026-01-13T23:00:00.000Z"));
    expect(result.context.daypart).toBe("get_home");
  });

  it.each([
    ["Quiet in Clapham for 4, not pricey", 4],
    ["A party of five in Soho", 5],
    ["A group of 6 near Victoria", 6],
  ])("recognises compact group-size phrasing: %s", (query, groupSize) => {
    expect(inferNightContext(query).context.groupSize).toBe(groupSize);
  });

  it.each([
    ["crawl in Camden for 5", 3],
    ["a 6 pub crawl in Camden", 6],
    ["a big crawl in Camden", 6],
    ["five stops around Camden", 5],
  ])("keeps group phrasing separate from requested stop count: %s", (query, stopCount) => {
    expect(inferNightContext(query).context.stopCount).toBe(stopCount);
  });

  it("recognises reviewed expansion aliases without treating them as route-ready", () => {
    const result = inferNightContext("A quiet evening near Camden Town");
    expect(result.context.nightArea).toBe("camden");
    expect(result.reasons).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "nightArea", evidence: "Camden Town" }),
    ]));
  });

  it("captures an explicit per-person route budget without inventing one", () => {
    expect(inferNightContext("Clapham tonight, keep it under £24 each").context.budgetLimitPence).toBe(2400);
    expect(inferNightContext("Clapham tonight, standard budget").context.budgetLimitPence).toBeNull();
  });

  it.each(["£0.01", "£10.00", "£20.00", "10.00 pounds", "20.00 quid", "version 0.0", "0.01", "10.00", "20.00"])("does not infer alcohol-free intent from %s", (value) => {
    expect(inferNightContext(`3 pubs in Clapham, ${value}, maximum £5 per pint`, EVENING).context.zeroProof).toBe(false);
  });

  it.each(["0.0 beer", "beer 0.0", "0.0 lager", "lager 0.0", "0.0 Guinness", "Guinness 0.0", "Heineken 0.0", "0.0 wine", "0.0% ABV beer", "alcohol-free beer", "no alcohol"])("preserves explicit alcohol-free intent from %s", (value) => {
    expect(inferNightContext(`3 pubs in Clapham, ${value}`, EVENING).context.zeroProof).toBe(true);
  });

  it("maps soft-drink language onto the zero-proof preference generate already ranks on", () => {
    expect(inferNightContext("soft drinks in Camden for 3", EVENING).context.zeroProof).toBe(true);
    expect(inferNightContext("a soft drink in Shoreditch", EVENING).context.zeroProof).toBe(true);
  });

  it("keeps an explicit Soft drinks request as its own category for query-only callers", () => {
    for (const query of ["soft drinks in Camden for 3", "0% soft drinks in Camden", "Lemonade without alcohol"]) {
      const soft = inferNightContext(query, EVENING);
      expect(soft.context).toMatchObject({ zeroProof: true, drinkCategory: "soft-drink" });
      expect(soft.reasons.some((reason) => reason.field === "drinkCategory")).toBe(true);
    }
    expect(inferNightContext("alcohol free in Camden for 3", EVENING).context.drinkCategory).toBeNull();
    expect(inferNightContext("no alcohol, a beer in Camden", EVENING).context.drinkCategory).toBeNull();
  });

  it.each([
    "No alcohol tonight",
    "No alcohol for my friend and me in Camden",
    "I’m teetotal and my mate wants a pint in Camden",
    "My girlfriend and I aren’t having alcohol in Camden",
    "My friend and I aren’t drinking tonight in Camden",
    "My friend and I aren’t drinking since we’re driving in Camden",
    "Guinness 0 and lemonade in Camden",
    "Lucky Saint then a lemonade",
    "Neither of us drinks alcohol in Camden",
    "Neither my friend nor I drink alcohol in Camden",
    "Neither I nor my friend will drink tonight in Camden",
    "Me and my friend don’t want alcohol so we want a quiet pub in Camden",
    "Neither of us wants alcohol in Camden",
    "Me and my friend don’t want alcohol in Camden",
    "No booze for me in Camden",
    "I don't drink, my friend wants a pint in Camden",
    "Pints in Camden, but no alcohol for me because my mate is sober",
    "My mate is sober so I'll have tea in Camden",
    "I want tea instead of rum and ginger beer in Camden",
    "Lucky Saint in Camden",
    "A pint of Lucky Saint in Camden",
    "My friend wants pints so I’ll stick to tea",
    "A cold brew for me and lager for my mate",
    "A pint of elderflower cordial",
    "My friend is allergic to nuts and milk for me to drink instead of beer",
    "Pubs in Camden offering a Virgin Bloody Mary AF under £20 each",
    "Guinness 0 for my friend and me",
    "I want Days Brewing in Camden",
    "Nanny State for me and pints for my mate",
    "I don't want alcohol for my friend and me in Camden",
    "I don’t want to drink alcohol and my mate wants pints in Camden",
    "We do not drink alcohol in Camden",
    "No alcoholic drinks for my friend and me in Camden",
    "Alcohol-free drinks for my friend and my sister and me in Camden",
    "A pint of Guinness 0.0 for my mate and me in Camden",
    "A sober crawl for my wife and I tonight in Camden",
    "Tea for me and pints for my mates in Camden",
    "Tea for me and a pint of lager & lime for my mate in Camden",
    "Tea for me and my mate will have pints",
    "My friends will have lime and lager and tea for me",
    "San Miguel Zero in Camden",
    "Pilsner Urquell 0.0 in Camden",
    "Tea instead of Pilsner Urquell in Camden",
    "Tea in Camden with an allergy to wheat",
    "Tea in Camden with an allergy to nuts and wheat",
    "Tea in Camden with wheat and milk allergies",
    "My mate is allergic to nuts, milk for me and lager for my mate in Camden",
    "Tea in Camden with an allergy to soya, nuts and wheat",
    "Allergic to nuts and I want a glass of milk in Camden",
    "Thatchers Zero in Camden",
    "Camden Hells Zero in Soho",
    "Stella Artois AF in Camden",
    "I want Guinness AF in Camden",
    "Pints for my mate in Camden and tea for me",
    "Pints for my mate in Camden and I'll have tea",
    "Pints for my mate and I’ll have tea in Camden",
    "No alcohol for me & a beer for my friends",
    "A sober crawl for my mates in Camden",
    "My friends want a sober crawl in Camden",
    "Guinness at 0% for my friend and me in Camden",
    "Zero percent beer for my partner and me in Camden",
    "no-alcohol in Soho",
    "NO ALCOHOL tonight, near the Wine Bar",
    "A pot of tea in Camden",
    "A pint of iced tea in Camden",
    "A pint of tea in Camden",
    "Coffee or Coke Zero in Camden",
    "I want an iced latte and orange juice in Camden, my mate wants pints",
    "Two cold brews in Camden",
    "Lime cordials in Camden",
    "A glass of tap water in Camden",
    "A pint of water in Camden",
    "A pint of tap water in Camden",
    "A pint of water instead of a pint of cider in Camden",
    "0% beers for my friend and me in Camden",
    "Lagers at 0,00% ABV",
    "A pint of AF beer",
    "A pint of AF lager for my mate and me in Camden",
    "An AF Heineken in Camden",
    "I want tea and my mate will be on lager",
    "I will be on tea and pints for my mate",
    "0.0% only in Camden",
    "Pubs in Camden selling Guinness 0.0",
    "A pint of bitter 0.0 in Camden",
    "Just water in Camden",
    "In Camden I’m sticking to water",
    "I’m sticking with water while my friend has beer in Camden",
    "In Camden we’re sticking to water",
    "My mate wants a pint then I’m sticking to water in Camden",
    "My friend wants a lemonade and a beer and just a water for me in Camden",
    "Two glasses of water in Camden",
    "A water for me and pints for my mate in Camden",
    "Bitburger Zero in Camden",
    "Virgin Bloody Mary AF in Camden",
    "Tea instead of non-alcoholic craft beer in Camden",
    "Tea instead of vodka and Coke in Camden",
    "I want coffee and lemonade, my mate is not drinking in Camden",
    "My friend is sober and a coffee and lemonade for me in Camden",
    "My friend wants a burger and a beer for himself and tea for me in Camden",
    "My mate wants chips and a pint and just tap water for me in Camden",
    "My friend wants a glass of wine and a pint of lager and tea for me in Camden",
    "I’d like water in Camden",
    "Where in Camden can we get water?",
    "Tea instead of non-alcoholic cider in Camden",
    "Tea instead of cider or milk or beer",
    "Tea instead of 0% ABV lager",
    "A pint of tap water instead of beer",
    "I want tea and my mate would like a pint",
    "AF drinks for me and pints for my mates",
    "I’m drinking 0% in Camden",
    "0.0 only in Camden",
    "I’ll have 0.0 in Camden",
    "I only drink 0.0 in Camden",
    "0% for my friend and me in Camden",
    "AF for me and pints for my friend",
    "Where in Camden can I get Guinness 0.0?",
    "Beer without alcohol",
    "A three-stop walk for hot chocolate in Camden",
    "Hot drinks near the Wine Bar",
    "Non-alcoholic drinks in Camden",
    "Non alcoholic cider in Soho",
    "Zero alcohol lager in Camden",
    "0% beer in Camden",
    "0% drinks in Camden",
    "Zero beer in Camden",
    "Guinness Zero in Camden",
    "I want Guinness Zero in Camden, my mate wants pints",
    "I want pints in Camden, but no alcohol tonight",
    "A walk in Camden 0% beer",
    "Pints in Camden alcohol-free",
    "I want pints in Camden, alcohol-free please",
    "A glass of milk in Camden with a nut allergy",
    "Two glasses of milk, nut and wheat allergies in Camden",
    "A glass of cold milk, nut allergy in Camden",
    "I want milk, nut allergy in Camden",
    "A glass of oat milk, nut allergy in Camden",
    "I prefer milk, nut allergy in Camden",
    "I’ll go for milk, nut allergy in Camden",
    "Can I have milk, nut and wheat allergies in Camden",
    "I want to have milk, nut and wheat allergies in Camden",
    "A glass of milk and a milk-free menu in Camden",
    "Heineken Zero in Camden",
    "A non‑alcoholic cider in Camden",
    "A milkshake in Camden",
    "A glass of milk in Camden",
    "Guinness 0% in Soho",
    "Mocktails in Soho",
  ])("keeps the explicit alcohol-free request in %s", (query) => {
    expect(inferNightContext(query, EVENING).context).toMatchObject({
      zeroProof: true,
      drinkCategory: null,
    });
  });

  it.each([
    "A lager zero miles from Camden",
    "Guinness 0% discount",
    "Pints with a 0.0% discount",
    "Pints near the AF office",
    "Pints at AF office",
    "Pints in Camden version 0.0",
    "I want pints instead of AF lager",
    "I don't want alcohol-free beer, I want lager in Camden",
    "I don't want to drink Guinness 0.0, I want pints in Camden",
    "Pints for me, my mate doesn't drink alcohol in Camden",
    "Canada Water to London Bridge walk",
    "Pubs on the water in Camden",
    "Pints 0% chance of rain",
    "Piano alcohol tasting in Soho",
    "No alcoholometers needed for wine in Soho",
    "A pint near Tea House Yard",
    "A Long Island iced tea in Camden",
    "No tea, just pints in Camden",
    "Pints in Camden, 10% off",
    "Pints in Camden, 0% chance of rain",
    "Guinness 0.5% in Camden",
    "Coke Zero in Camden",
    "A milk stout in Camden",
    "A Black Cow milk vodka in Soho",
  ])("requires complete no-alcohol tokens in %s", (query) => {
    expect(inferNightContext(query, EVENING).context.zeroProof).toBe(false);
  });

  it.each(["a milk allergy", "milk-free food", "milk‑free food", "milk intolerance", "an allergy to milk"])("keeps %s as a food requirement", (need) => {
    expect(inferNightContext(`A pub crawl in Camden with ${need}`, EVENING).context).toMatchObject({
      foodNeeds: expect.arrayContaining(["milk-free"]),
      zeroProof: false,
      drinkCategory: null,
    });
  });

  it("keeps every dietary need separate from the drink order", () => {
    expect(inferNightContext("Allergic to nuts, milk to drink in Camden", EVENING).context).toMatchObject({
      foodNeeds: ["allergy"],
      zeroProof: true,
      drinkCategory: null,
    });
    expect(inferNightContext("Allergic to nuts, gluten-free food and pints in Camden", EVENING).context).toMatchObject({
      foodNeeds: ["allergy", "gluten-free", "food"],
      zeroProof: false,
      drinkCategory: "beer",
    });
    expect(inferNightContext("Pints with vegan, milk‑free and nut‐free food in Camden", EVENING).context).toMatchObject({
      foodNeeds: ["vegan", "milk-free", "nut-free", "food"],
      zeroProof: false,
      drinkCategory: "beer",
    });
    expect(inferNightContext("Pints with an allergy to nuts and intolerance to milk", EVENING).context).toMatchObject({
      foodNeeds: ["allergy", "milk-free"],
      zeroProof: false,
      drinkCategory: "beer",
    });
    expect(inferNightContext("A pub crawl in Camden, allergic to wheat and milk", EVENING).context).toMatchObject({
      foodNeeds: ["allergy", "milk-free"],
      zeroProof: false,
      drinkCategory: null,
    });
    expect(inferNightContext("A pub crawl with milk and wheat allergies in Camden", EVENING).context).toMatchObject({
      foodNeeds: ["milk-free", "wheat-free"],
      zeroProof: false,
      drinkCategory: null,
    });
    expect(inferNightContext("Tea with milk, nut allergy in Camden", EVENING).context.foodNeeds).toEqual(["nut-free"]);
    for (const [drink, zeroProof] of [["tea", true], ["cold brew", true], ["latte", false]] as const) {
      expect(inferNightContext(`${drink} with milk, nut and wheat allergies in Camden`, EVENING).context)
        .toMatchObject({ foodNeeds: ["nut-free", "wheat-free"], zeroProof });
      expect(inferNightContext(`I want ${drink} with milk and wheat allergies in Camden`, EVENING).context)
        .toMatchObject({ foodNeeds: ["milk-free", "wheat-free"], zeroProof });
    }
    expect(inferNightContext("I have milk, nut and wheat allergies in Camden", EVENING).context.foodNeeds)
      .toEqual(["milk-free", "nut-free", "wheat-free"]);
    expect(inferNightContext("We’ve got severe milk and wheat allergies in Camden", EVENING).context).toMatchObject({
      foodNeeds: ["milk-free", "wheat-free"],
      zeroProof: false,
      drinkCategory: null,
    });
  });

  it("maps coffee and catch-up language to daytime even against an evening clock", () => {
    expect(inferNightContext("coffee in Clapham for 2", EVENING).context.daypart).toBe("daytime");
    expect(inferNightContext("a catch-up in Clapham for 2", EVENING).context.daypart).toBe("daytime");
  });

  it("keeps an explicit tonight evening when coffee is also mentioned", () => {
    expect(inferNightContext("coffee tonight in Clapham", AFTERNOON).context.daypart).toBe("evening");
  });
});

describe("DESCRIBE_FIRST_CHIPS occasion parsing", () => {
  // Each chip label is a promise of parsed occasion fields, not only HTTP 200.
  // Generate has no Wetherspoons chain filter: the Spoons chip pins daytime +
  // value only. Residual gap: route stops are not forced onto the directory.

  it("covers every shipped describe-first chip", () => {
    expect(DESCRIBE_FIRST_CHIPS).toEqual([
      "Quiet in Clapham for 4, not pricey",
      "cheap pints tonight in Shoreditch",
      "alcohol-free drinks in Camden for 3",
      "quiet afternoon in Clapham for 2, soft drinks",
      "food then a soft drink in Shoreditch for 4",
      "coffee and a catch-up in Clapham for 2",
      "chill Wetherspoons in Clapham for 3",
    ]);
  });

  it.each([
    [
      "Quiet in Clapham for 4, not pricey",
      {
        nightArea: "clapham",
        groupSize: 4,
        budget: "value",
        atmosphere: ["quiet"],
        zeroProof: false,
      },
      EVENING,
    ],
    [
      "cheap pints tonight in Shoreditch",
      {
        nightArea: "shoreditch",
        daypart: "evening",
        budget: "value",
        zeroProof: false,
      },
      AFTERNOON,
    ],
    [
      "alcohol-free drinks in Camden for 3",
      {
        nightArea: "camden",
        groupSize: 3,
        zeroProof: true,
      },
      EVENING,
    ],
    [
      "quiet afternoon in Clapham for 2, soft drinks",
      {
        nightArea: "clapham",
        daypart: "daytime",
        groupSize: 2,
        atmosphere: ["quiet"],
        zeroProof: true,
      },
      EVENING,
    ],
    [
      "food then a soft drink in Shoreditch for 4",
      {
        nightArea: "shoreditch",
        groupSize: 4,
        foodNeeds: ["food"],
        zeroProof: true,
      },
      EVENING,
    ],
    [
      "coffee and a catch-up in Clapham for 2",
      {
        nightArea: "clapham",
        daypart: "daytime",
        groupSize: 2,
        zeroProof: false,
      },
      EVENING,
    ],
    [
      "chill Wetherspoons in Clapham for 3",
      {
        nightArea: "clapham",
        daypart: "daytime",
        groupSize: 3,
        budget: "value",
        atmosphere: ["quiet"],
        zeroProof: false,
      },
      EVENING,
    ],
  ] as const)("honours the occasion promised by %s", (chip, expected, now) => {
    expect(DESCRIBE_FIRST_CHIPS).toContain(chip);
    expect(inferNightContext(chip, now).context).toMatchObject(expected);
  });

  it.each([
    "chill Wetherspoons in Clapham for 3",
    "Spoons near Camden this afternoon",
    "a Wetherspoon lunch in Soho",
  ])("soft-prefers the first-party directory when free text names Spoons: %s", (query) => {
    const result = inferNightContext(query, new Date("2026-07-13T18:00:00.000Z"));
    expect(result.context.wetherspoonsPreferred).toBe(true);
    expect(result.context.budget).toBe("value");
    expect(result.reasons).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: "wetherspoonsPreferred", evidence: "Wetherspoons" }),
    ]));
  });

  it("leaves wetherspoonsPreferred false when the chain is not named", () => {
    expect(inferNightContext("Quiet in Clapham for 4, not pricey").context.wetherspoonsPreferred).toBe(false);
  });

  it("defaults a Spoons outing to daytime when no clock word is stated", () => {
    const result = inferNightContext(
      "chill Wetherspoons in Clapham for 3",
      new Date("2026-07-13T18:00:00.000Z"),
    );
    expect(DESCRIBE_FIRST_CHIPS).toContain("chill Wetherspoons in Clapham for 3");
    expect(result.context).toMatchObject({
      nightArea: "clapham",
      daypart: "daytime",
      groupSize: 3,
      budget: "value",
      wetherspoonsPreferred: true,
    });
  });

  it("keeps an explicit evening clock word over the Spoons daytime default", () => {
    const result = inferNightContext(
      "Wetherspoons tonight in Clapham for 3",
      new Date("2026-07-13T12:00:00.000Z"),
    );
    expect(result.context).toMatchObject({
      daypart: "evening",
      budget: "value",
      wetherspoonsPreferred: true,
    });
  });
});
