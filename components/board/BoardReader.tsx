"use client";

import type { Route } from "next";
import Link from "next/link";
import Image from "next/image";
import { useEffect, useReducer, useRef, useState } from "react";
import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { useContributionGate } from "@/components/identity/ContributionGateDialog";
import { Button } from "@/components/ui/button";
import { ARRIVAL_FROM_PARAM } from "@/lib/arrivalWelcome";
import { BOARD_READ_FOOD_LINE, BOARD_READ_MAX_ROWS } from "@/lib/boardRead";
import { formatGbp } from "@/lib/formatGbp";
import { menuCheckedDate } from "@/lib/menuCheck";
import { pickNativePhoto } from "@/lib/nativeCamera";
import { isNativeApp } from "@/lib/nativePlatform";
import { photoRefusal } from "@/lib/pintDropReceipt";
import { boardRowDraft, confirmBoardRows, readBoard } from "./boardReaderClient";
import { transitionMenuScan } from "@/lib/menuScan";
import MenuReviewRows from "./MenuReviewRows";
import "./boardReader.css";

type ReaderProps = { venueId: string; venueName: string; onLogged?: () => void };

export default function BoardReader(props: ReaderProps) {
  const viewer = useViewerSession();
  const { user } = useAuth();
  if (viewer.unresolved) return <p className="boardReaderHint" aria-busy="true">Checking your account</p>;
  if (viewer.signedOut) {
    const params = new URLSearchParams({ [ARRIVAL_FROM_PARAM]: `/pubs/${encodeURIComponent(props.venueId)}#board` });
    return <div className="boardReader">
      <p className="boardReaderHint">Sign in to scan a menu and log its prices under your name.</p>
      <Button asChild><Link prefetch={false} href={`/login?${params}` as Route}>Sign in</Link></Button>
    </div>;
  }
  return <SignedInReader key={`${user?.id}:${props.venueId}`} {...props} />;
}

function SignedInReader({ venueId, venueName, onLogged }: ReaderProps) {
  const { requestContribution, contributionGateDialog } = useContributionGate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [scan, dispatch] = useReducer(transitionMenuScan, { phase: "photo" });
  const [error, setError] = useState("");
  const [preview, setPreview] = useState("");
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const busy = scan.phase === "reading" || scan.phase === "sending";

  function choosePhoto(file?: File) {
    if (!file) return;
    const refusal = photoRefusal(file);
    setError(refusal ?? "");
    if (!refusal) {
      setPreview(URL.createObjectURL(file));
      dispatch({ type: "choose", photo: file });
    }
  }

  async function openPicker() {
    if (!isNativeApp()) return inputRef.current?.click();
    const pick = await pickNativePhoto("board");
    if (pick.outcome === "chosen") choosePhoto(pick.file);
    else if (pick.outcome !== "cancelled") setError(pick.message);
  }

  async function read() {
    if (scan.phase !== "photo" || !scan.photo) return;
    const photo = scan.photo;
    setError("");
    await requestContribution(async (auth) => {
      dispatch({ type: "read" });
      const result = await readBoard(auth, venueId, photo);
      if (result.ok) {
        dispatch({ type: "review", photo, rows: result.proposals.map(boardRowDraft), keptOut: result.keptOut, requestId: crypto.randomUUID() });
      } else if (result.kind === "keyless") {
        dispatch({ type: "unavailable", message: result.error });
      } else {
        dispatch({ type: "retryPhoto" });
        if (result.kind === "gate") return { status: result.status, error: result.error };
        setError(result.error);
      }
    });
  }

  async function confirm() {
    if (scan.phase !== "review") return;
    const selected = scan.rows.filter((row) => row.ticked);
    if (!selected.length) return;
    setError("");
    await requestContribution(async (auth) => {
      dispatch({ type: "send" });
      const result = await confirmBoardRows(auth, venueId, selected, scan.photo, scan.requestId);
      if (result.ok) {
        dispatch({ type: "saved", receipt: result.receipt });
        onLogged?.();
      } else {
        dispatch({ type: "retryReview" });
        if (result.status) return { status: result.status, error: result.error };
        setError(result.error);
      }
    });
  }

  if (scan.phase === "unavailable") return <p className="boardReaderLine" role="status">{scan.message}</p>;
  const review = scan.phase === "review" || scan.phase === "sending" ? scan : null;
  const count = review?.rows.filter((row) => row.ticked).length ?? 0;
  return <div className="boardReader">
    <input ref={inputRef} className="boardReaderInput" type="file" accept="image/jpeg,image/png,image/webp"
      aria-label={`Menu photo at ${venueName}`} data-testid="board-photo-input"
      onChange={(e) => { choosePhoto(e.target.files?.[0]); e.target.value = ""; }} />
    {scan.phase === "photo" || scan.phase === "reading" ? <>
      <p className="boardReaderHint">Photograph the drinks list or board. Pal reads up to {BOARD_READ_MAX_ROWS} lines for you to check.</p>
      {scan.photo ? <p className="boardReaderName">{scan.photo.name}</p> : null}
      <div className="boardReaderActions">
        <Button type="button" variant={scan.photo ? "secondary" : "primary"} disabled={busy} onClick={() => void openPicker()}>
          {scan.photo ? "Change the photo" : "Choose a photo"}
        </Button>
        {scan.photo ? <Button type="button" disabled={busy} data-testid="board-read" onClick={() => void read()}>
          {busy ? "Reading the menu…" : "Read the menu"}
        </Button> : null}
      </div>
      <p className="boardReaderHint">Photos you send for a bill or price check are read by an AI model.</p>
    </> : null}
    {review ? <>
      <h3 className="boardReaderHeading">{review.rows.length ? "Check the menu prices" : "No drink prices found"}</h3>
      <p className="boardReaderHint">{review.rows.length
        ? "Edit any drink, serving or price. Untick a line to leave it out."
        : "Try a closer photo with the drink names and prices in view."}</p>
      {preview ? <details className="boardReaderPhoto"><summary>View your menu photo</summary>
        <Image src={preview} alt={`Menu photographed at ${venueName}`} width={960} height={720} unoptimized />
      </details> : null}
      <MenuReviewRows rows={review.rows} busy={busy} update={(id, patch) =>
        dispatch({ type: "edit", id, patch })} />
      {review.keptOut.length ? <details><summary>Food left out ({review.keptOut.length})</summary>
        <ul>{review.keptOut.map((line) => <li key={line.id}>{line.name} · {formatGbp(line.pricePence / 100)}. {BOARD_READ_FOOD_LINE}</li>)}</ul>
      </details> : null}
      {count ? <p className="boardReaderHint">Your menu photo and selected prices will be public under your handle.</p> : null}
      <div className="boardReaderActions">
        {count ? <Button disabled={busy} data-testid="board-confirm" onClick={() => void confirm()}>
          {busy ? "Saving…" : `Log ${count} ${count === 1 ? "price" : "prices"}`}
        </Button> : null}
        <Button variant="secondary" disabled={busy} onClick={() => void openPicker()}>Another photo</Button>
      </div>
    </> : null}
    {scan.phase === "done" ? <>
      <h3 className="boardReaderHeading">Menu checked <time dateTime={scan.receipt.checkedAt}>{menuCheckedDate(scan.receipt.checkedAt)}</time></h3>
      <p role="status">{scan.count} {scan.count === 1 ? "price" : "prices"} logged at {venueName}.</p>
      <div className="boardReaderActions">
        <Button asChild><Link href={`/p/${scan.receipt.id}`}>View menu prices</Link></Button>
        <Button variant="secondary" onClick={() => void openPicker()}>Another photo</Button>
      </div>
    </> : null}
    {error ? <p className="boardReaderError" role="alert">{error}</p> : null}
    {contributionGateDialog}
  </div>;
}
