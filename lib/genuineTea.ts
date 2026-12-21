const SINGLE_SIZES = ["Single drink", "Regular", "Reg", "Large", "M", "L", "For one", "Tea for one"] as const;
type TeaServing = "Cup" | "Pot" | typeof SINGLE_SIZES[number];

// Tea is filed as `other`, or now and then as a soft drink or coffee. A cocktail,
// a shot, a spirit or a beer that names tea is never a cup of tea.
const TEA_CATEGORIES = new Set(["other", "soft-drink", "coffee"]);
const TEA_WORD = /\b(?:tea|teas|chai)\b/i;
// Iced and bubble teas are cold drinks, afternoon and cream teas are meals, and
// Hogs Back TEA is a bitter. A line that also sells coffee is two drinks.
const NOT_A_CUP_OF_TEA =
  /\b(?:iced?|cold|(?:fruite)?bubble|boba|lemonade|sparkling|kombucha|long island|afternoon|cream|high|kettle|hogs back|spritz|tea-quila|shot|coffee|espresso|latte|chocolate|cake|scones?|sandwich(?:es)?)\b/i;
const SHARED = /\b(?:for (?:two|three|four|[2-9]|\d{2,})|serves|sharing|jug)\b/i;
const POT = /^pot(?: of tea| for (?:one|1))?$/i;
const CUP = /^(?:cup|mug)$/i;
const NOT_STATED = /^(?:|unknown|not stated)$/i;

/**
 * A priced row that is a hot tea for one person, and the serving it names.
 * Returns null for anything else, so an iced tea, a tea cocktail, a pot for two
 * or a size we cannot read never lands in the tea lens.
 */
export function genuineTeaListing(row: {
  category: string;
  drinkLabel?: string | null;
  servingSize?: string | null;
}): { serving: TeaServing | null } | null {
  const label = (row.drinkLabel ?? "").trim();
  if (!TEA_CATEGORIES.has(row.category) || !TEA_WORD.test(label) || NOT_A_CUP_OF_TEA.test(label)) return null;
  const size = (row.servingSize ?? "").trim();
  if (SHARED.test(size) || SHARED.test(label)) return null;
  if (POT.test(size) || ((NOT_STATED.test(size) || /^for one$/i.test(size)) && /^pot of\b/i.test(label))) return { serving: "Pot" };
  if (CUP.test(size)) return { serving: "Cup" };
  if (NOT_STATED.test(size)) return { serving: null };
  const serving = SINGLE_SIZES.find(s => s.toLowerCase() === size.toLowerCase());
  return serving ? { serving } : null;
}
