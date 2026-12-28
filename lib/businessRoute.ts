export const BUSINESS_PATH = "/business";

/** True inside PubMaxx for Business, which shows none of the drinkers' app around it. */
export function isBusinessPath(pathname: string | null | undefined): boolean {
  return pathname === BUSINESS_PATH || Boolean(pathname?.startsWith(`${BUSINESS_PATH}/`));
}

/** The sections of a pub's working page, in the order its tabs show them. */
export const BUSINESS_SECTIONS = ["tonight", "prices", "stock", "page"] as const;
export type BusinessSection = (typeof BUSINESS_SECTIONS)[number];

export const BUSINESS_SECTION_LABELS: Record<BusinessSection, string> = {
  tonight: "Tonight",
  prices: "Prices",
  stock: "Stock",
  page: "Your page",
};

const SECTION_PARAM = "section";
const FIRST_SECTION: BusinessSection = "tonight";

/** The section an address names. Tonight, when it names none or one we do not have. */
export function readBusinessSection(search: string): BusinessSection {
  const named = new URLSearchParams(search).get(SECTION_PARAM);
  return BUSINESS_SECTIONS.find((section) => section === named) ?? FIRST_SECTION;
}

/** The same query with another section in it. Tonight is the plain address. */
export function withBusinessSection(search: string, section: BusinessSection): string {
  const query = new URLSearchParams(search);
  if (section === FIRST_SECTION) query.delete(SECTION_PARAM);
  else query.set(SECTION_PARAM, section);
  const text = query.toString();
  return text ? `?${text}` : "";
}
