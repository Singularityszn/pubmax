// Some published labels hold a page's menu text, or only a strength, instead of a name.
const MENU_TEXT = /[£☘↓]|\b(?:menus?|draught (?:beer|cask)|price range|loading)|^(?:now|copenhagen\s*,\s*denmark)$/i;

/** The listed drink's name, or null where the label does not give one. */
export function headlineDrink(label: string | null | undefined): string | null {
  const name = label?.trim() ?? "";
  if (MENU_TEXT.test(name)) return null;
  return /\p{L}{2}/u.test(name.replace(/\b(?:pint|abv)\b/gi, "")) ? name : null;
}

