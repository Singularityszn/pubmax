import "server-only";

import { loadFeaturedOpenTable } from "@/lib/featuredOpenTable.server";
import type { FeaturedOpenTableSelection } from "@/lib/featuredOpenTableSelection";
import { createHostedNight } from "@/lib/hostedNight.server";
import type { createHostedVenue } from "@/lib/hostedVenue.server";

type Floor = ReturnType<typeof createHostedVenue>;
type Reservation = Pick<NonNullable<ReturnType<Floor["read"]>>, "id" | "venueId" | "partySize" | "revision" | "secured" | "from">;

type Assignment = {
  requestId: string; venueId: string; venue: { read(id: string): Reservation | null; apply?: Floor["apply"] };
  meetingName: string; revealAt: number; pub?: string; area?: string;
};
type NightInputs = Parameters<typeof createHostedNight>;

export function createHostedSession(crew: NightInputs[0], options: NightInputs[1], assigned: () => Assignment | null) {
  let start = Date.parse(crew.startsAt);
  let visible = crew.visibility === "open";
  const { clock } = options;

  function reservation() {
    const current = assigned();
    if (!current || !current.meetingName.trim() || !current.venueId.trim()
      || !Number.isSafeInteger(current.revealAt) || current.revealAt > start) return null;
    const table = current.venue.read(current.requestId);
    if (!table?.secured || table.venueId !== current.venueId || table.from !== start) return null;
    return { current, table };
  }

  const night = createHostedNight(crew, options, {
    seats: () => reservation()?.table.partySize ?? 0,
    cancel() {
      const current = assigned();
      const table = current?.venue.read(current.requestId);
      if (current && table && table.venueId === current.venueId && table.from === start) {
        current.venue.apply?.(table.id, table.revision, { type: "cancelled" });
      }
    },
  });

  function reveal(actor: string) {
    const guest = night.guest(actor);
    const booking = reservation();
    if (!guest?.codes.length || !booking) return { status: "unavailable", help: "contact-host" } as const;
    const { revealAt, meetingName, venueId } = booking.current;
    if (clock() < revealAt) return { status: "scheduled", revealAt } as const;
    return { status: "revealed", meetingName, venueId, hostHandle: crew.owner.handle, help: guest.help,
      ...(booking.current.pub && { pub: booking.current.pub, area: booking.current.area }) } as const;
  }

  function eligible(selection: FeaturedOpenTableSelection) {
    const booking = reservation();
    const host = night.host(crew.owner.memberId);
    return visible && booking && host && !host.cancelled && host.totals.remaining > 0
      && selection.crewId === crew.crewId && selection.hostHandle === crew.owner.handle
      && selection.meetingVenueId === booking.table.venueId && Date.parse(selection.startsAt) === start
      && clock() >= booking.current.revealAt && clock() < start;
  }

  async function featured(selection: FeaturedOpenTableSelection | null) {
    if (!selection) return { status: "not-configured" } as const;
    if (!eligible(selection)) return { status: "missing" } as const;
    const result = await loadFeaturedOpenTable(selection, clock());
    if (!eligible(selection)) return { status: "missing" } as const;
    if (result.status !== "upcoming") return result;
    // The public preview cannot see pending offers on this roster.
    return { ...result, table: { ...result.table, placesLine: null } };
  }

  function move(actor: string, startsAt: string, endsAt: number) {
    if (!night.move(actor, startsAt, endsAt)) return false;
    start = Date.parse(startsAt);
    return true;
  }
  function publish(actor: string, value: boolean) {
    if (actor === crew.owner.memberId) visible = value;
    night.publish(actor, value);
  }
  return { night: { ...night, move, publish }, reveal, featured };
}
