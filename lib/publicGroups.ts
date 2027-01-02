import type { OutingHome } from "@/lib/hostedOutings.server";

type DateCard = OutingHome["publicDates"][number];
type PublicGroup = { next: DateCard; later: DateCard[] };

const normalise = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");

/** Group only public dates from the same host. The meeting point stays behind the invitation. */
export function publicGroups(dates: readonly DateCard[], query: string, now: number) {
  const groups = new Map<string, PublicGroup>();
  const words = normalise(query).split(" ");
  const upcoming = dates.filter(date => date.visibility === "public" && !date.cancelled && date.club && Date.parse(date.start) > now)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  for (const date of upcoming) {
    const label = normalise([date.title, date.organiser, date.format].join(" "));
    if (!words.every(word => label.includes(word))) continue;
    const key = JSON.stringify([date.club, normalise(date.organiser), date.format, normalise(date.title)]);
    const group = groups.get(key);
    if (group) group.later.push(date);
    else groups.set(key, { next: date, later: [] });
  }
  return [...groups.values()];
}
