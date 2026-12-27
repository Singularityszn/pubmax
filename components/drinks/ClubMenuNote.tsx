import { akademia } from "@/lib/akademiaClubMenu";
import { holborn } from "@/lib/holbornClubMenu";
import { type clubMenus, musicHall } from "@/lib/ukBaseClubs";

function clubDate(value: string) {
  return new Date(value).toLocaleDateString("en-GB", {
    timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric",
  });
}

export function ClubMenuNote({ club }: { club: (typeof clubMenus)[number] }) {
  const dated = "documentDate" in club;
  return <>
    <a className="clubMenuSource" href={club.menu} target="_blank" rel="noopener noreferrer">Venue menu</a>
    {dated && <>{" · File dated "}<time dateTime={club.documentDate}>{clubDate(club.documentDate)}</time></>}
    {dated ? " · Link checked " : " · Checked "}<time dateTime={club.checkedAt}>{clubDate(club.checkedAt)}</time>
    {club.id === akademia.id && ". Package prices are totals. The 12.5% service charge is optional."}
    {club.id === holborn.id && ". Mixers cost extra with spirits. Bottle service includes mixers. The 12.5% service charge is optional."}
    {club.id === musicHall.id && ". The venue suggests an optional 5% for live music."}
  </>;
}
