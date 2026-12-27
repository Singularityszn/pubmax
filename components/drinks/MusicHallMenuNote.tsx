import { musicHall } from "@/lib/ukBaseClubs";

const menuDate = new Date(musicHall.checkedAt).toLocaleDateString("en-GB", {
  timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric",
});

export function MusicHallMenuNote() {
  return <>
    <a className="clubMenuSource" href={musicHall.menu} target="_blank" rel="noopener noreferrer">Venue menu</a>
    {" · Checked "}<time dateTime={musicHall.checkedAt}>{menuDate}</time>
    {". The venue suggests an optional 5% for live music."}
  </>;
}
