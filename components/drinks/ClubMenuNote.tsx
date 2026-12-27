import { type clubMenus, musicHall } from "@/lib/ukBaseClubs";

export function ClubMenuNote({ club }: { club: (typeof clubMenus)[number] }) {
  const menuDate = new Date(club.checkedAt).toLocaleDateString("en-GB", {
    timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric",
  });
  return <>
    <a className="clubMenuSource" href={club.menu} target="_blank" rel="noopener noreferrer">Venue menu</a>
    {" · Checked "}<time dateTime={club.checkedAt}>{menuDate}</time>
    {club.id === musicHall.id && ". The venue suggests an optional 5% for live music."}
  </>;
}
