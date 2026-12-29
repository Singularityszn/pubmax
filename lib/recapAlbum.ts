import type { KeptNight } from "@/lib/planKeptNight.server";

export type AlbumAction = "photos" | "share";
type Choices = NonNullable<KeptNight["albums"]>;
type State =
  | { phase: "closed" }
  | { phase: "choosing"; action: AlbumAction; choices: Choices }
  | { phase: "open"; action: AlbumAction; storyId: string };
type Event =
  | { type: "ready"; action: AlbumAction; storyId: string; choices: KeptNight["albums"] }
  | { type: "pick"; storyId: string }
  | { type: "close" };

export function transitionRecapAlbum(state: State, event: Event): State {
  switch (event.type) {
    case "ready":
      if (state.phase !== "closed") return state;
      return event.choices && event.choices.length > 1
        ? { phase: "choosing", action: event.action, choices: event.choices }
        : { phase: "open", action: event.action, storyId: event.storyId };
    case "pick":
      if (state.phase !== "choosing" || !state.choices.some(({ id }) => id === event.storyId)) return state;
      return { phase: "open", action: state.action, storyId: event.storyId };
    case "close":
      return { phase: "closed" };
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}
