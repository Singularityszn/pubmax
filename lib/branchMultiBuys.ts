import menus from "@/data/pintchecker_multibuys.json";

// A group shares one printed quantity and total. The source never confirms that
// every combination is allowed. These are not single servings or timed offers.
const products: Record<string, string> = menus.products;
const groups = menus.groups.map(({ title, items }) => ({
  title,
  terms: "Check which drinks can be combined.",
  choices: items.map(id => products[id]!),
}));
const branches = new Map(Object.entries(menus.branches));

export const multiBuyVenueIds = [...branches.keys()];

export function branchMultiBuys(venueId: string) {
  const branch = branches.get(venueId);
  if (!branch) return;
  return {
    source: menus.source + branch.ref,
    checkedAt: branch.checkedAt,
    notice: "Ask the pub when the offers apply and which drinks you can mix.",
    deals: branch.deals.map(index => groups[index]!),
  };
}
