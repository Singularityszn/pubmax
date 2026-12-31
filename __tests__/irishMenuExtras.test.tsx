import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import * as aliases from "@/lib/venueAliases";
import { IrishMenuExtras } from "@/app/pubs/[id]/IrishMenuExtras";
import { iePriceRow } from "@/lib/iePriceRow";
import { brunchBarAfterMiss, extraMenus } from "@/lib/irishMenuExtras.server";

const menu = (id: string) => renderToStaticMarkup(<IrishMenuExtras id={id} />);

it("keeps the Rearden’s class separate from the cocktail prices and the second building pin", () => {
  const text = menu("venue-ie-n13021692299");
  expect(text).toContain("Cocktail masterclass");
  expect(text).toContain("Reardens, 26 Washington Street, Cork, T12 WNP8.");
  expect(text).toContain("€40.00");
  expect(text).toContain("two-hour session");
  expect(text).toContain("per person");
  expect(text).not.toContain("€13.00");
  expect(menu("venue-ie-w258916507")).not.toContain("Cocktail masterclass");
});

it("resolves a previous brunch bar id only when it leads to a verified venue", async () => {
  const alias = vi.spyOn(aliases, "lookupCanonicalVenueId");
  try {
    alias.mockResolvedValue({ status: "resolved", venueId: "venue-ie-n1146292447" });
    expect((await brunchBarAfterMiss("venue-ie-n88"))?.name).toBe("Egans");
    alias.mockResolvedValue({ status: "resolved", venueId: "venue-ie-n99" });
    expect(await brunchBarAfterMiss("venue-ie-n1146292447")).toBeNull();
    alias.mockResolvedValue({ status: "unavailable" });
    expect(await brunchBarAfterMiss("venue-ie-n1146292447")).toBeNull();
  } finally {
    alias.mockRestore();
  }
});

it("keeps the qualifying brunch drinks and the historic printed GF labels", () => {
  const brunch = menu("venue-ie-n1146292447");
  expect(brunch).toContain("Prosecco");
  expect(brunch).toContain("bottled lager");
  const trinity = menu("venue-ie-n1423559526");
  expect(trinity.match(/\(GF\)/g)).toHaveLength(10);
});

it("shows the bundle total with its conditions and keeps all extras out of ordinary prices", () => {
  const drinks = menu("venue-ie-w252812519");
  expect(drinks).toContain("Monday to Wednesday");
  expect(drinks).toContain("2 of the same");
  expect(drinks).toContain("€20.00");
  expect(drinks).not.toContain("€10.00");
  expect(drinks).not.toMatch(/memas\.ie|https?:\/\//);
  expect(menu("venue-uk-w252812519")).toBe("");
  const pye = menu("venue-ie-n11572594365");
  expect(pye).toContain("Dundrum rooftop only");
  expect(pye).toContain("Groups of six or more pay 10% service");
  expect(pye).toContain("Pint (assumed)");
  for (const sheet of extraMenus) {
    for (const item of sheet.items) {
      expect(iePriceRow({ ...sheet, ...item })).toBeNull();
    }
  }
});

it("preserves both prices in each dated pair and keeps the closed venue in the archive", () => {
  const trinity = menu("venue-ie-n1423559526");
  expect(trinity).toContain("November 2025");
  expect(trinity).toContain("Fridays and Saturdays from 10pm");
  expect(trinity).toContain("September 2022");
  expect(trinity.match(/€\d+\.\d\d/g)).toHaveLength(182);
  expect(trinity.match(/No late price/g)).toHaveLength(2);
  expect(trinity).toMatch(/Guinness Stout(?:(?!<\/tr>).)*€7\.20(?:(?!<\/tr>).)*€7\.50/);
  expect(trinity).toMatch(/Guinness Stout(?:(?!<\/tr>).)*€8\.10(?:(?!<\/tr>).)*€8\.40/);
  const castle = menu("venue-ie-n10983896409");
  expect(castle).toContain("temporary closure");
  expect(castle).toContain("29 Dec 2026");
  expect(castle).toContain("Half Pint");
  expect(castle).not.toContain("Deals and packages");
});
