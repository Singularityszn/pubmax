import { isCiderLabel } from "@/lib/beerPintServing";
import { beerForPrice } from "@/lib/beers";
import { isComparablePintServing, isPintServingField } from "@/lib/comparablePint.mjs";
import { isDemoDrinkProvenance, type Drink } from "@/lib/drinks";
import { genuineTeaListing } from "@/lib/genuineTea";
import { londonDayKey } from "@/lib/londonHour";
import { nearDrinkForBeer, type NearDrinkId } from "@/lib/nearDrinks";
import { isNonAlcoholicDrink } from "@/lib/nonAlcoholicDrinks";

// Which "Find a drink nearby" lists one menu line belongs to, by the line's own words.

const MIXED_WINE =
  /\b(?:lemonade|soda|spritz(?:er)?|cordial|tonic|cocktail|mocktail|sangria|mulled|gl[uü]hwein|punch|cooler|mimosa|bellini|kir(?![ -]yianni)|(?:orange|apple|cranberry) juice|(?:wine|tasting) flight)\b/i;
// Many bottles name only the maker, so the houses that make nothing still are listed too.
const SPARKLING_WINE =
  /\b(?:spark(?:l?ing|le)|fizz|prosecco|champagne|cava|cr[eé]mant?|brut|spumante|frizz?anti?e?|frizzenti|asti spumante|moscato d.asti|lambrusco|franciacorta|sekt|p[eé]t[- ]?nat|blanc de blancs?|blanc de noirs?|classic cuv[eé]e|freixenet (?:20cl|mini)|mo[eë]t|chandon|lanson|clicquot|mumm|nyetimber|bollinger|taittinger|pol roger|laurent[- ]perrier|perrier[- ]jou[eë]t|dom p[eé]rignon|krug|ruinart|pommery|broadwood.?s folly|ridgeview|henners|hattingley|bouvet|mistinguett|billecart|joseph perrier|heide?sieck|nosecco)\b/i;
const FORTIFIED_WINE =
  /\b(?:port|porto|sherry|madeira|marsala|vermouth|fortified|lbv|late bottled?|tawny|ruby|(?<!tinto )fino|manzanilla|amontillado|oloross?o|pedro xim[eé]nez|ximinez|tio pepe|bristol cream|cockburn.?s?|sandeman|kopke|dow.?s|croft original|martini|cinzano|dubonnet|ginger wine|pineau d\w+ charentes|beaumes|maury|banyuls|rutherglen|frontignan|starboard)\b/i;

/** A still wine. The menu's own section says it is wine, so its label needs no grape or colour. */
function isStillWineLabel(label: string): boolean {
  return label.trim().length >= 3 && ![MIXED_WINE, SPARKLING_WINE, FORTIFIED_WINE].some((words) => words.test(label));
}

const COFFEE_WORD = /\b(?:coffee|espresso|americano|latte|cappuccino|flat white|cortado|macchiato|mocha)\b/i;
const NOT_A_COFFEE =
  /\b(?:martini|irish|liqueur|baileys|kahlua|tia maria|affogato|cocktail|vodka|rum|whiske?y|brandy|cognac|amaretto|limoncello|tequila|gin)\b/i;

/** A coffee the row's own label names, never a coffee cocktail or a pudding. */
export function isCoffeeLabel(label: string | null | undefined): boolean {
  return typeof label === "string" && COFFEE_WORD.test(label) && !NOT_A_COFFEE.test(label);
}

const COKE_WORD = /\b(?:coke|coca\s*-?\s*cola)\b/i;
/** A mixer is an add-on, a float is a pudding, and a spirit with Coke is another drink. */
const NOT_A_COKE = /\b(?:mixers?|dash|splash|top|float|pepsi|rum|vodka|whiske?y|bourbon|jack|jd|gin|bacardi|morgan|refills?|with)\b|[+&]/i;

function isCokeLabel(label: string): boolean {
  return COKE_WORD.test(label) && !NOT_A_COKE.test(label);
}

const CATEGORY_LISTS: ReadonlySet<string> = new Set(["cocktail", "whisky", "gin", "rum", "vodka", "shot"]);
const ALCOHOL: ReadonlySet<string> = new Set(["beer", "wine", ...CATEGORY_LISTS]);

export function nearDrinkListsFor(drink: Pick<Drink, "name" | "category" | "servingSize">, assumedPint = false): NearDrinkId[] {
  const { name, category, servingSize } = drink;
  const lists: NearDrinkId[] = [];
  if (ALCOHOL.has(category) && isNonAlcoholicDrink(name)) return ["alcohol-free"];
  if (category === "beer") {
    // A beer with no stated size can be a bottle, so only a printed or an assumed pint counts here.
    if (!isCiderLabel(name) && isComparablePintServing({ cheapestPint: name })
      && (assumedPint || nearDrinkSize(servingSize) === "Pint")) lists.push("pint");
    const beer = beerForPrice(name);
    if (beer) lists.push(nearDrinkForBeer(beer.id));
  }
  if (category === "wine" && isStillWineLabel(name)) lists.push("wine");
  if (category === "alcohol-free" && name.trim().length >= 3) lists.push("alcohol-free");
  if (category === "coffee" && isCoffeeLabel(name)) lists.push("coffee");
  if (genuineTeaListing({ category, drinkLabel: name, servingSize })) lists.push("tea");
  else if (category === "soft-drink") lists.push("soft-drink", ...(isCokeLabel(name) ? ["coke" as const] : []));
  if (CATEGORY_LISTS.has(category)) lists.push(category as NearDrinkId);
  return lists;
}

/** The size a menu line states, in one spelling. Null means the menu states none. */
export function nearDrinkSize(serving: string | null | undefined, assumedPint = false): string | null {
  const text = (serving ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (assumedPint || !text || /^(?:unknown|not stated|.*size not stated|.*\(assumed\))$/.test(text)) return null;
  if (/^(?:1 ?)?(?:pint|pt)(?: glass)?$|^568 ?ml$/.test(text)) return "Pint";
  // "Draught" says how it is poured, not how much.
  if (isPintServingField(text)) return null;
  if (/^(?:half|half[- ]pint|½ ?(?:pint|pt)|1\/2 ?(?:pint|pt)|284 ?ml)(?: glass)?$/.test(text)) return "Half";
  if (/^(?:third|third[- ]pint|third of a pint|⅓ ?(?:pint|pt)|1\/3 ?(?:pint|pt))$/.test(text)) return "Third";
  if (/^(?:two[- ]thirds?|two[- ]thirds? pint|⅔ ?(?:pint|pt)|2\/3 ?(?:pint|pt))$/.test(text)) return "Two thirds";
  const volume = /^(\d+(?:\.\d+)?) ?(ml|cl|l)(?: (glass|bottle|can|carafe))?$/.exec(text);
  if (volume) {
    const ml = Number(volume[1]) * (volume[2] === "l" ? 1000 : volume[2] === "cl" ? 10 : 1);
    const vessel = volume[3] && volume[3] !== "glass" ? ` ${volume[3]}` : "";
    return `${Math.round(ml * 10) / 10} ml${vessel}`;
  }
  return text.length > 32 ? null : `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/** A listed figure with a source. An estimate, a sample or a menu-only line is never one. */
export function isListedNearDrink(drink: Drink): boolean {
  const { provenance, priceGbp } = drink;
  return Number.isFinite(priceGbp) && priceGbp > 0 && !provenance.menuOnly && provenance.priceColumn === undefined
    && !isDemoDrinkProvenance(provenance) && provenance.source !== "app-dataset" && Boolean(provenance.observedAt);
}

export function isSameDrinkName(a: string, b: string): boolean {
  const plain = (name: string) => name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
  return plain(a) === plain(b);
}

/**
 * The menu line behind a map pin's pint. A pin that names its beer takes that beer only.
 * One that names none takes a stated pint at its price, or the one beer there with no stated size.
 */
export function pinnedMenuPint(
  menu: readonly Drink[],
  pin: { amount: number; day: string; name?: string },
): { name: string; size: string | null } | null {
  const lines = menu
    .filter((drink) => isListedNearDrink(drink) && Math.round(drink.priceGbp * 100) === pin.amount
      && londonDayKey(Date.parse(drink.provenance.observedAt!)) === pin.day
      && nearDrinkListsFor(drink, true).includes("pint")
      && (!pin.name || isSameDrinkName(drink.name, pin.name)))
    .map(({ name, servingSize, provenance }) => ({ name, size: nearDrinkSize(servingSize, provenance.assumedPint) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const pint = lines.find(({ size }) => size === "Pint");
  if (pint) return pint;
  const unstated = lines.filter(({ size }) => size === null);
  return unstated[0] && unstated.every(({ name }) => isSameDrinkName(name, unstated[0]!.name)) ? unstated[0] : null;
}
