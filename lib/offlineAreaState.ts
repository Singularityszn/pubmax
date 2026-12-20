type OfflineAreaState =
  | { phase: "inactive" }
  | { phase: "ready"; saved: string[]; message: string }
  | { phase: "saving"; saved: string[]; slug: string; message: string };

type OfflineAreaEvent =
  | { type: "read"; saved: string[] | null }
  | { type: "save"; slug: string; name: string }
  | { type: "finished"; slug: string; message: string; saved?: string[] };

export function transitionOfflineArea(state: OfflineAreaState, event: OfflineAreaEvent): OfflineAreaState {
  switch (event.type) {
    case "read":
      if (state.phase === "saving") return state;
      if (!event.saved) return { phase: "inactive" };
      return { phase: "ready", saved: event.saved, message: "" };
    case "save":
      if (state.phase !== "ready") return state;
      return { phase: "saving", saved: state.saved, slug: event.slug, message: `Saving ${event.name}…` };
    case "finished":
      if (state.phase !== "saving" || state.slug !== event.slug) return state;
      return { phase: "ready", saved: event.saved ?? state.saved, message: event.message };
  }
}
