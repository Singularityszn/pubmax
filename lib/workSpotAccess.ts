import type { VerifiedWorkAccessEvidence } from "@/lib/nearDesk";
import { londonDateTimeInputToIso } from "@/lib/londonDateTimeInput";

const observedAt = "2026-12-12";
const spitalfields = "https://secondhome.io/coworking-space-london/east-london/";
const dayPass = "https://secondhome.io/day-passes/";
const oldStreet = "https://work.life/coworking/london/old-street/";
const library = "https://www.hackney.gov.uk/libraries-parks-and-leisure/libraries/shoreditch-library";

const accessByOsmRef: Readonly<Record<string, readonly VerifiedWorkAccessEvidence[]>> = {
  w217340531: [
    { statement: "Day pass: from £25 per person, plus VAT. Final cost not stated.", sourceName: "Second Home", sourceUrl: dayPass, observedAt },
    { statement: "Day pass access ends at 6pm. Start time not stated.", dayPassEndsAtLocal: "18:00", sourceName: "Second Home", sourceUrl: spitalfields, observedAt },
    { statement: "Day pass includes a desk, Wi-Fi, tea and filter coffee.", topic: "wifi", sourceName: "Second Home", sourceUrl: dayPass, observedAt },
  ],
  w157314591: [
    { statement: "Day passes offered. Price, VAT and access period not stated.", sourceName: "Work.Life", sourceUrl: oldStreet, observedAt },
    { statement: "Flex is a monthly membership. Its price is not stated. It gives 24-hour access on booked days.", sourceName: "Work.Life", sourceUrl: oldStreet, observedAt },
    { statement: "Membership includes Wi-Fi, tea, coffee and snacks.", topic: "wifi", sourceName: "Work.Life", sourceUrl: oldStreet, observedAt },
  ],
  n252524762: [
    { statement: "Library membership is free and required. Desk access and other costs are not stated.", sourceName: "Hackney Council", sourceUrl: library, observedAt },
  ],
};

export function workSpotAccessFor(osmRef: string): VerifiedWorkAccessEvidence[] {
  return [...(accessByOsmRef[osmRef] ?? [])];
}

export function checkWorkSession(
  evidence: readonly VerifiedWorkAccessEvidence[],
  start: string,
  end: string,
): "incomplete" | "invalid" | "ends-after-access" | "unknown" {
  if (!start || !end) return "incomplete";
  const startIso = londonDateTimeInputToIso(start);
  if (!startIso) return "invalid";
  const endIso = londonDateTimeInputToIso(end, new Date(startIso));
  if (!endIso) return "invalid";
  const endTime = evidence.find((fact) => fact.dayPassEndsAtLocal)?.dayPassEndsAtLocal;
  if (!endTime) return "unknown";
  const accessEnd = londonDateTimeInputToIso(`${start.slice(0, 10)}T${endTime}`);
  if (!accessEnd) return "unknown";
  return endIso > accessEnd ? "ends-after-access" : "unknown";
}
