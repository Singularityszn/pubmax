"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerHandle } from "@/components/auth/useViewerHandle";
import { usePassportRead, type OwnerPointsRead } from "@/components/profile/PassportData";
import { useViewerSession } from "@/components/auth/useViewerSession";
import SiteNav from "@/components/nav/SiteNav";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { Button } from "@/components/ui/button";
import EmptyState from "@/components/ui/empty-state";
import { RowList, RowListItem } from "@/components/ui/row-list";
import Screen from "@/components/ui/screen";
import SocialSectionTabs from "@/components/social/SocialSectionTabs";
import { profilePath } from "@/lib/appLink";
import { authedActionFetch } from "@/lib/authedFetch";
import { LEAGUES_COPY } from "@/lib/leagues";
import { LOG_IN_PUBLIC_HREF } from "@/lib/logInPublicDrops";
import {
  CREW_BOARD_COPY,
  MATES_BOARD_COPY,
  parseMatesBoard,
  type MatesBoardAnswer,
} from "@/lib/matesBoard";
import { crewBoardPath, crewPath } from "@/lib/socialCrewsUi";
import { BOARD_EARN_RULES, type PointsBreakdown } from "@/lib/points";
import { discardBody } from "@/lib/responseBody";

import BoardChart from "./BoardChart";
import BoardPoints, { BoardSpendingNote } from "./BoardPoints";
import "./matesBoard.css";

type State =
  | { status: "loading" }
  | { status: "ready"; board: MatesBoardAnswer }
  | { status: "signed-out" }
  | { status: "closed"; message: string }
  | { status: "error" };

function nf(value: number): string {
  return value.toLocaleString("en-GB");
}

function Board({ board, read }: { board: MatesBoardAnswer; read: OwnerPointsRead }) {
  const copy = board.crewTitle ? CREW_BOARD_COPY : MATES_BOARD_COPY;
  const hasMates = board.rows.some((row) => !row.self);
  return (
    <>
      <BoardChart board={board} read={read} list={rows => (
        <RowList label={board.crewTitle ?? MATES_BOARD_COPY.title}>
          {rows.map((row) => (
            <RowListItem
              key={row.handle}
              href={profilePath(row.handle)}
              className={row.self ? "matesBoardRow matesBoardRow--you" : "matesBoardRow"}
              lead={
                <>
                  <span className="matesBoardPlace">{row.place}</span>
                  <HandleAvatar handle={row.handle} size={36} className="matesBoardAvatar" />
                </>
              }
              title={row.self ? MATES_BOARD_COPY.you : `@${row.handle}`}
              meta={`Level ${row.level}`}
              trailing={
                <span className="matesBoardPoints">
                  {nf(row.total)}
                  <span className="sr-only"> {row.total === 1 ? "point" : "points"}</span>
                </span>
              }
            />
          ))}
        </RowList>
      )} />
      {!hasMates ? (
        <EmptyState title={copy.noMatesTitle} action={board.crewTitle ? undefined : <Link prefetch={false} href="/social">Find your lot</Link>}>
          {copy.noMatesBody}
        </EmptyState>
      ) : null}
      {board.capped ? <p className="matesBoardNote">{copy.capped}</p> : null}
      {board.status === "degraded" ? (
        <p className="matesBoardNote" role="status">
          {MATES_BOARD_COPY.degraded}
        </p>
      ) : null}
    </>
  );
}

export default function MatesBoardClient({ crewId }: { crewId?: string } = {}): React.JSX.Element {
  const copy = crewId ? CREW_BOARD_COPY : MATES_BOARD_COPY;
  const returnTo = crewId ? crewBoardPath(crewId) : "/social/leaderboard";
  const { accountRevision } = useAuth();
  const { signedOut, unresolved } = useViewerSession();
  const [result, setResult] = useState<{ revision: number; value: State }>({
    revision: accountRevision,
    value: { status: "loading" },
  });
  const state: State = signedOut
    ? { status: "signed-out" }
    : !unresolved && result.revision === accountRevision ? result.value : { status: "loading" };
  const handle = useViewerHandle();
  const read = usePassportRead<PointsBreakdown>("points", handle ?? "", !unresolved && !signedOut && state.status !== "signed-out");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (unresolved || signedOut) return;
    const controller = new AbortController();
    const update = (value: State) => {
      if (!controller.signal.aborted) setResult({ revision: accountRevision, value });
    };
    void Promise.resolve().then(() => {
      update({ status: "loading" });
    });
    const endpoint = crewId ? `/api/social/mates-board?crew=${encodeURIComponent(crewId)}` : "/api/social/mates-board";
    authedActionFetch(endpoint, {
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
    }, { requiresIdentity: true })
      .then(async (response) => {
        if (response.status === 401) {
          discardBody(response);
          update({ status: "signed-out" });
          return;
        }
        if (response.status === 403 || (crewId && response.status === 404)) {
          const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
          update({ status: "closed", message: typeof body?.error === "string" ? body.error : MATES_BOARD_COPY.error });
          return;
        }
        if (!response.ok) {
          discardBody(response);
          throw new Error("Mates' board unavailable");
        }
        const board = parseMatesBoard(await response.json());
        if (!board || (crewId && !board.crewTitle)) throw new Error("Mates' board malformed");
        update({ status: "ready", board });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) return;
        update({ status: "error" });
      });
    return () => controller.abort();
  }, [accountRevision, attempt, crewId, signedOut, unresolved]);

  const boardBody = state.status === "loading" ? (
    <p className="matesBoardNote" role="status">{MATES_BOARD_COPY.loading}</p>
  ) : state.status === "signed-out" ? (
    <EmptyState title={copy.signIn} action={<Link prefetch={false} href={`/login?mode=signin&from=${encodeURIComponent(returnTo)}`}>Sign in</Link>} />
  ) : state.status === "closed" ? (
    <EmptyState title={state.message} action={<Link prefetch={false} href="/social">Open Social</Link>} />
  ) : state.status === "error" ? (
    <EmptyState
      title={MATES_BOARD_COPY.error}
      action={
        <Button type="button" variant="ghost" onClick={() => setAttempt((value) => value + 1)}>
          Try again
        </Button>
      }
    />
  ) : (
    <Board key={accountRevision} board={state.board} read={read} />
  );

  return (
    <div className="matesBoardShell">
      <SiteNav />
      <div className="matesBoardTabs">
        <SocialSectionTabs active="board" />
      </div>
      <Screen
        as="main"
        id="main"
        title={<span className="sr-only">{copy.title}</span>}
        titleId="mates-board-page-title"
        actionsAfterContent
        primary={<Link<string> prefetch={false} href={LOG_IN_PUBLIC_HREF}>{`Log a price · +${BOARD_EARN_RULES[0].points}`}</Link>}
        secondary={crewId
          ? <Link<string> prefetch={false} href={crewPath(crewId)}>Back to crew</Link>
          : <Link prefetch={false} href="/social/leagues">{LEAGUES_COPY.door}</Link>}
      >
        <section className="matesBoard" aria-labelledby="mates-board-title" aria-busy={state.status === "loading"}>
          {state.status !== "ready" && (
            <header className="podiumHead">
              <div className="podiumTitle"><h2 id="mates-board-title">Leaderboard</h2></div>
            </header>
          )}
          {boardBody}
        </section>
        {state.status !== "signed-out" && state.status !== "closed" && (
          <div className="boardGuide">
            <BoardPoints read={read} handle={handle} />
            <BoardSpendingNote />
          </div>
        )}
      </Screen>
    </div>
  );
}
