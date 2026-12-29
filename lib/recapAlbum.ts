import type { NightStoryInboxItem } from "@/lib/nightMemoryStore";

export type RecapAlbum = { id: string; title: string; host: boolean; hint?: string };

// Inbox order changes on every edit. Even albums started in the same minute
// need a reference that stays with the album, never its position in the list.
function shortReference(id: string, others: RecapAlbum[]) {
  let code = id.slice(-4);
  let ties = others.filter((other) => other.id.endsWith(code));
  for (let i = 0; ties.length && i < id.length; i++) {
    const remaining = ties.filter((other) => other.id[i] === id[i]);
    if (remaining.length < ties.length) code += id[i];
    ties = remaining;
  }
  return code.toUpperCase();
}

export function recapAlbums(joined: Pick<NightStoryInboxItem, "id" | "title" | "createdAt" | "membership">[]): RecapAlbum[] {
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  });
  const albums = joined.map(({ id, title, membership, createdAt }) => {
    const timestamp = Date.parse(createdAt);
    const started = Number.isFinite(timestamp) ? time.format(timestamp) : null;
    return { id, title, host: membership.role === "host", started };
  });
  return albums.map(({ id, title, host, started }) => {
    const others = albums.filter((item) => item.id !== id && item.title === title && item.host === host);
    if (!others.length) return { id, title, host };
    const ties = others.filter((item) => item.started === started);
    const hint = [started && `Started ${started}`, (!started || ties.length > 0) && shortReference(id, ties)].filter(Boolean).join(" · ");
    return { id, title, host, hint };
  });
}

export type AlbumAction = "photos" | "share";
type State =
  | { phase: "closed" }
  | { phase: "choosing"; action: AlbumAction; choices: RecapAlbum[] }
  | { phase: "open"; action: AlbumAction; storyId: string };
type Event =
  | { type: "ready"; action: AlbumAction; storyId: string; choices: RecapAlbum[] | undefined }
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
