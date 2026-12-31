"use client";

// Friends-only "who's out tonight" board on You. lib/socialFeed.ts owns its read policy.
// Renders only when the viewer has a claimed handle; empty when the lot is quiet.

import Link from "next/link";
import { useOutTonight } from "@/components/profile/useFriendAvailability";
import { displayHandle } from "@/lib/handleDisplay";
import HandleAvatar from "@/components/profile/HandleAvatar";
import ReadUnavailable from "@/components/ui/read-unavailable";
import { useFocusHandoff } from "@/components/ui/useFocusHandoff";
import { tryGetNightArea, type NightAreaSlug } from "@/lib/nightAreas";
import { normalizeHandle } from "@/lib/profiles";
import { relativeTime } from "@/lib/relativeTime";
import "./outTonightBeacon.css";

type Props = {
  /** Signed-in viewer handle. Empty when signed out — the board stays hidden. */
  viewerHandle: string;
};

type CheckInDto = {
  handle?: string;
  areaSlug?: string | null;
  note?: string | null;
  createdAt?: string;
  avatarUrl?: string;
};

type BoardRow = {
  handle: string;
  areaName: string | null;
  note: string | null;
  createdAt: string;
  ago: string;
  avatarUrl?: string;
};

function toBoardRows(checkIns: CheckInDto[]): BoardRow[] {
  return checkIns
    .map((row) => {
      const handle = normalizeHandle(row.handle ?? "");
      if (!handle) return null;
      const areaSlug = row.areaSlug as NightAreaSlug | null | undefined;
      const areaName = tryGetNightArea(areaSlug)?.name ?? null;
      const createdAt = typeof row.createdAt === "string" ? row.createdAt : "";
      return {
        handle,
        areaName,
        note: typeof row.note === "string" && row.note.trim() ? row.note.trim() : null,
        createdAt,
        ago: relativeTime(createdAt),
        ...(typeof row.avatarUrl === "string" ? { avatarUrl: row.avatarUrl } : {}),
      };
    })
    .filter((row): row is BoardRow => row !== null);
}

export default function OutTonightBoard({ viewerHandle }: Props) {
  const viewer = normalizeHandle(viewerHandle);
  const { board, failed, owner, retry } = useOutTonight(viewer);
  const { targetRef, press } = useFocusHandoff<HTMLElement>();
  if (!owner) return null;

  if (!failed && !board) {
    return (
      <section ref={targetRef} tabIndex={-1} className="beaconCard beaconBoard" aria-labelledby="beacon-board-title" aria-busy="true">
        <p className="beaconKicker" id="beacon-board-title">Friends out tonight</p>
        <p className="beaconMuted">Checking who&rsquo;s out&hellip;</p>
      </section>
    );
  }

  if (failed) {
    return (
      <section ref={targetRef} tabIndex={-1} className="beaconCard beaconBoard" aria-labelledby="beacon-board-title">
        <p className="beaconKicker" id="beacon-board-title">Friends out tonight</p>
        <div role="alert">
          <ReadUnavailable subject="who's out tonight" onRetry={(event) => press(event, retry)} />
        </div>
      </section>
    );
  }

  const rows = toBoardRows(board?.status === "out" ? board.friends : []);
  if (!rows.length) {
    return (
      <section ref={targetRef} tabIndex={-1} className="beaconCard beaconBoard" aria-labelledby="beacon-board-title">
        <p className="beaconKicker" id="beacon-board-title">Friends out tonight</p>
        <p className="beaconMuted">No friends are out tonight.</p>
        <p className="beaconPrivacy">
          Only you and your friends can see each other here.
        </p>
        <p className="beaconPrivacy">
          <Link className="beaconBoardFindLot" href="/social">
            Find friends
          </Link>
        </p>
      </section>
    );
  }

  return (
    <section ref={targetRef} tabIndex={-1} className="beaconCard beaconBoard" aria-labelledby="beacon-board-title">
      <p className="beaconKicker" id="beacon-board-title">Friends out tonight</p>
      <ul className="beaconBoardList">
        {rows.map((row) => (
          <li key={row.handle} className="beaconBoardRow">
            <Link className="beaconBoardLink" prefetch={false} href={`/u/${encodeURIComponent(row.handle)}`}>
              <HandleAvatar
                handle={row.handle}
                avatarUrl={row.avatarUrl}
                className="beaconBoardAvatar"
                imageClassName="beaconBoardAvatar"
                size={36}
              />
              <span className="beaconBoardCopy">
                <span className="beaconBoardLine">
                  <span className="beaconBoardHandle">{displayHandle(row.handle)}</span>
                  <span className="beaconBoardVerb"> is out</span>
                  {row.areaName ? (
                    <span className="beaconBoardWhere"> in {row.areaName}</span>
                  ) : null}
                </span>
                {row.note ? <span className="beaconBoardNote">{row.note}</span> : null}
                {row.ago ? (
                  <time className="beaconBoardMeta" dateTime={row.createdAt}>
                    {row.ago}
                  </time>
                ) : null}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="beaconPrivacy">Only friends can see this. It clears after two hours.</p>
    </section>
  );
}
