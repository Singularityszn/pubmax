export type ExportSheet = { name: string; title: string };

export type DownloadState = { sheets: ExportSheet[] | null } & (
  | { phase: "ready" | "failed" }
  | { phase: "asking"; attempt: number }
);
type DownloadEvent =
  | { type: "ask"; attempt: number }
  | { type: "done"; attempt: number; sheets?: ExportSheet[] }
  | { type: "failed"; attempt: number };

export function transitionDownload(state: DownloadState, event: DownloadEvent): DownloadState {
  switch (event.type) {
    case "ask":
      return state.phase === "asking" ? state : { phase: "asking", sheets: state.sheets, attempt: event.attempt };
    case "failed":
    case "done":
      if (state.phase !== "asking" || state.attempt !== event.attempt) return state;
      return event.type === "failed" ? { phase: "failed", sheets: state.sheets }
        : { phase: "ready", sheets: event.sheets ?? state.sheets };
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}
