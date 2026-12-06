import type { BoardReadKeptOut, BoardReadProposal } from "@/lib/boardRead";
import type { MenuCheckReceipt } from "@/lib/menuCheck";

export type BoardRowDraft = BoardReadProposal & { priceGbp: string; ticked: boolean };
type Review = { photo: File; rows: BoardRowDraft[]; keptOut: BoardReadKeptOut[]; requestId: string };
type Scan =
  | { phase: "photo"; photo?: File }
  | { phase: "reading"; photo: File }
  | ({ phase: "review" | "sending" } & Review)
  | { phase: "done"; receipt: MenuCheckReceipt; count: number }
  | { phase: "unavailable"; message: string };

type Event =
  | { type: "choose"; photo: File }
  | { type: "read" | "retryPhoto" | "send" | "retryReview" }
  | ({ type: "review" } & Review)
  | { type: "unavailable"; message: string }
  | { type: "edit"; id: string; patch: Partial<BoardRowDraft> }
  | { type: "saved"; receipt: MenuCheckReceipt };

export function transitionMenuScan(state: Scan, event: Event): Scan {
  switch (event.type) {
    case "choose": return { phase: "photo", photo: event.photo };
    case "read": return state.phase === "photo" && state.photo ? { phase: "reading", photo: state.photo } : state;
    case "retryPhoto": return state.phase === "reading" ? { phase: "photo", photo: state.photo } : state;
    case "unavailable": return { phase: "unavailable", message: event.message };
    case "review": return state.phase === "reading" && state.photo === event.photo
      ? { phase: "review", photo: event.photo, rows: event.rows, keptOut: event.keptOut, requestId: event.requestId }
      : state;
    case "edit": return state.phase === "review" ? {
      ...state, rows: state.rows.map((row) => row.id === event.id ? { ...row, ...event.patch } : row),
    } : state;
    case "send": return state.phase === "review" ? { ...state, phase: "sending" } : state;
    case "retryReview": return state.phase === "sending" ? { ...state, phase: "review" } : state;
    case "saved": return state.phase === "sending"
      ? { phase: "done", receipt: event.receipt, count: state.rows.filter((row) => row.ticked).length }
      : state;
  }
}
