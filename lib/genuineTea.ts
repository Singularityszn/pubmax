/** The serving a tea listing names. `null` means the menu does not say. */
export type TeaServing = "Cup" | "Pot";

/** The query-only soft-drink refinement that puts the map under tea. */
export const TEA_SUBTYPE_ID = "soft-drink-tea";

// Tea is filed as `other`, or now and then as a soft drink or coffee. A cocktail,
// a shot, a spirit or a beer that names tea is never a cup of tea.
const TEA_CATEGORIES = new Set(["other", "soft-drink", "coffee"]);
const TEA_WORD = /\b(?:tea|teas|chai)\b/i;
// Iced and bubble teas are cold drinks, afternoon and cream teas are meals, and
// Hogs Back TEA is a bitter. A line that also sells coffee is two drinks.
const NOT_A_CUP_OF_TEA =
  /\b(?:iced?|cold|bubble|boba|long island|afternoon|cream|high|kettle|hogs back|spritz|tea-quila|shot|coffee|espresso|latte|chocolate|cake|scones?|sandwich(?:es)?)\b/i;
const SHARED = /\b(?:for two|for 2|serves|sharing|jug)\b/i;
const POT = /\bpot\b|^(?:tea )?for one$/i;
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
  if (POT.test(size) || (NOT_STATED.test(size) && /^pot of\b/i.test(label))) return { serving: "Pot" };
  if (CUP.test(size)) return { serving: "Cup" };
  return NOT_STATED.test(size) ? { serving: null } : null;
}
