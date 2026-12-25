import { formatGbp } from "@/lib/formatGbp";

/** A search result shows about this many characters of a title. */
const TITLE_ROOM = 60;

/**
 * The search title of a pub with a listed pint. A long name keeps its price: the location gives up the end of its
 * postcode, then its area. The postcode goes last, because it tells two pubs of one name apart.
 */
export function pricedTitle({ name, area, postcode, priceGbp, before = "" }: {
  name: string; area?: string; postcode?: string; priceGbp: number; before?: string;
}) {
  const subject = `${before}${formatGbp(priceGbp)} pint`;
  const titles = [[area, postcode], [area, postcode?.split(" ")[0]], [postcode ?? area]].map((parts) => {
    const location = parts.filter(Boolean).join(" ");
    return `${location ? `${name}, ${location}` : name} | ${subject}`;
  });
  return titles.find((title) => title.length <= TITLE_ROOM) ?? titles.at(-1)!;
}
