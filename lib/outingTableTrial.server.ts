import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createHostedVenue } from "@/lib/hostedVenue.server";
import { londonDateTimeInputFromIso } from "@/lib/planIntake";
import { tableHold } from "@/lib/tableHolds";
import type { VenueAreasRead } from "@/lib/venueAreas";

const venueId = "trial-floor";
const revision = z.number().int().nonnegative();
const operation = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("request") }),
  z.strictObject({ type: z.literal("hold"), revision, areaId: z.string(), partySize: z.number().int() }),
  z.strictObject({ type: z.enum(["accepted", "declined", "cancelled"]), revision }),
]);

// One shared, fictitious floor per local store. No contact data or delivery transport.
export function trialFloor(clock: () => number) {
  const areas = [{ id: "snug", name: "Snug", seats: 8 }, { id: "room", name: "Back room", seats: 20 }]
    .map((area) => ({ ...area, state: "free" as const, stateAt: new Date(clock()).toISOString(), revision: 1 }));
  const inventory: VenueAreasRead = { status: "ready", areas };
  const venue = createHostedVenue(venueId, () => ({ inventory, existing: [] }), clock);
  return function prepare(start: string, meetingName: string, capacity: number) {
    let requestId = randomUUID();
    const read = () => venue.read(requestId);
    function windowForRequest() {
      const [date, time] = londonDateTimeInputFromIso(start)!.split("T");
      const stay = tableHold(date!, time!, false);
      return stay && stay.from === Date.parse(start) ? { ...stay, date: date!, time: time! } : null;
    }
    function change(input: unknown, occupied: number) {
      const action = operation.safeParse(input);
      if (!action.success) return null;
      const command = action.data;
      if (command.type === "request") {
        const window = windowForRequest();
        if (!window || window.from <= clock()) return null;
        return venue.submit({ id: requestId, venueId, partySize: capacity, date: window.date, time: window.time,
          delivery: "emailed", fixture: null }, window.from);
      }
      if (command.type === "hold" && (command.partySize < occupied || command.partySize > capacity)) return null;
      return venue.apply(requestId, command.revision, command);
    }
    function edit(next: string, meeting: string) {
      if (next !== start || meeting !== meetingName) {
        const old = read();
        if (old) venue.apply(old.id, old.revision, { type: "cancelled" });
        requestId = randomUUID();
        start = next;
        meetingName = meeting;
      }
    }
    function view() {
      const table = read();
      const window = windowForRequest();
      return {
        status: table?.status ?? "unrequested", revision: table?.revision ?? 0,
        area: table?.areaId, size: table?.partySize ?? capacity, secured: table?.secured ?? false,
        areas: areas.map(({ id, name }) => ({ id, name, free: window ? venue.remaining(id, window.from, window.until) : 0 })),
      } as const;
    }
    const assignment = () => ({ requestId, venueId, venue, meetingName, revealAt: Date.parse(start) - 3600_000 });
    return { assignment, change, edit, view };
  };
}
