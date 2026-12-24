"use client";

import type { Route } from "next";
import { CalendarHeart, ChevronRight, Images, ListOrdered, Map as MapIcon, MessageCircleHeart, Stamp, Trophy, UserPlus, type LucideIcon } from "lucide-react";

import MapDoorLink from "@/components/nav/MapDoorLink";
import { Button } from "@/components/ui/button";
import { RowList, RowListItem } from "@/components/ui/row-list";
import { profilePath } from "@/lib/appLink";
import { ICON_SIZE } from "@/lib/iconScale";
import { myListPath } from "@/lib/myListTabs";

import { usePassportRead, type PassportBeenRead } from "./PassportData";

import "./profileDoors.css";

type Door = { title: string; line: string; href: Route; icon: LucideIcon };

/** The ways on from your own profile, one row each. */
export default function ProfileDoors({ handle, social }: { handle: string; social: boolean }) {
  const been = usePassportRead<PassportBeenRead>("been", handle).body;
  const own = profilePath(handle);
  const doors: Door[] = [
    {
      title: "Pint Passport",
      line: been?.count === 0 ? "Get your first stamp" : been ? `${been.count} ${been.count === 1 ? "pub" : "pubs"}` : "See your stamps",
      href: `${own}#passport-been` as Route,
      icon: Stamp,
    },
    ...(social ? [
      { title: "My pubs", line: "Been, ranked and want to visit", href: myListPath("been"), icon: ListOrdered },
      { title: "Invite your mates", line: "Share your add link", href: `/add/${encodeURIComponent(handle)}` as Route, icon: UserPlus },
    ] : []),
    { title: "Pub Pal", line: "Plan the next one", href: "/pal", icon: MessageCircleHeart },
    ...(social ? [{ title: "Leaderboard", line: "You and your mates", href: "/social/leaderboard" as Route, icon: Trophy }] : []),
    { title: "Memories", line: "Photos from your nights", href: `${own}#night-memories` as Route, icon: Images },
    { title: "Year in Pints", line: "Your year so far", href: "/pal#year-in-pints" as Route, icon: CalendarHeart },
  ];
  return (
    <nav className="profileDoors" aria-label="Your pubs">
      <RowList>
        {doors.map(({ title, line, href, icon: Icon }) => (
          <RowListItem
            key={title}
            href={href}
            lead={<Icon size={ICON_SIZE.control} aria-hidden="true" />}
            title={title}
            meta={line}
            trailing={<ChevronRight size={ICON_SIZE.inline} aria-hidden="true" />}
          />
        ))}
      </RowList>
      <div className="profileDoorsMap">
        <Button asChild variant="secondary">
          <MapDoorLink><MapIcon size={ICON_SIZE.inline} aria-hidden="true" />Explore the map</MapDoorLink>
        </Button>
      </div>
    </nav>
  );
}
