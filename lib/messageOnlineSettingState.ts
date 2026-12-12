type OnlineSettingError = "limited" | "unknown";
type Attempt = { id: number; revision: number };
export type OnlineSettingState =
  | { phase: "idle" }
  | ({ phase: "saving" } & Attempt)
  | { phase: "error"; kind: OnlineSettingError }
  | ({ phase: "retrying"; kind: OnlineSettingError } & Attempt);
export type OnlineSettingEvent =
  | ({ type: "save" | "retry" } & Attempt)
  | ({ type: "confirmed" } & Attempt)
  | ({ type: "failed"; kind: OnlineSettingError } & Attempt);

export const INITIAL_ONLINE_SETTING: OnlineSettingState = { phase: "idle" };

export function transitionOnlineSetting(state: OnlineSettingState, event: OnlineSettingEvent): OnlineSettingState {
  switch (event.type) {
    case "save":
      return state.phase === "idle" || state.phase === "error" ? { phase: "saving", id: event.id, revision: event.revision } : state;
    case "retry":
      return state.phase === "error" ? { phase: "retrying", kind: state.kind, id: event.id, revision: event.revision } : state;
    case "confirmed":
      return (state.phase === "saving" || state.phase === "retrying") && state.id === event.id && state.revision === event.revision
        ? INITIAL_ONLINE_SETTING : state;
    case "failed":
      return (state.phase === "saving" || state.phase === "retrying") && state.id === event.id && state.revision === event.revision
        ? { phase: "error", kind: event.kind } : state;
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}
