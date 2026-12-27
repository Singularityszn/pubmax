import { musicHall } from "@/lib/ukBaseClubs";

const menuDate = new Date(musicHall.checkedAt).toLocaleDateString("en-GB", {
  timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric",
});

export function MusicHallMenuNote() {
  return <>
    <a href={musicHall.menu} target="_blank" rel="noopener noreferrer">Venue menu</a>
    {" · Checked "}<time dateTime={musicHall.checkedAt}>{menuDate}</time>
    {". The 5% contribution to performers is optional."}
  </>;
}
