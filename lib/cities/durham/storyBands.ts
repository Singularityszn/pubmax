// Durham Place-story corridors — same StoryBand shape as London
// (lib/storyBands.ts). Anchors are Durham landmark ids from
// lib/cities/durham/landmarks.ts; selected via storyBandsForCity.
// Deep link: ?band=bailey-crawl

import type { StoryBand } from "@/lib/storyBands";

export const durhamStoryBands: StoryBand[] = [
  {
    id: "bailey-crawl",
    title: "Bailey crawl",
    copy:
      "The Bailey crawl is Durham's student round: the Saddler Street pubs below the cathedral, the Market Place, then the short walk to Elvet Bridge. Mind the hills on the way back.",
    kind: "modern",
    anchorLandmarkIds: [
      "shakespeare",
      "victoria",
      "durham-cathedral",
      "market-place",
      "durham-station",
    ],
    colourToken: "amber",
    radiusKm: 0.5,
    sources: [
      {
        label: "Wikipedia: The Bailey, Durham",
        url: "https://en.wikipedia.org/wiki/The_Bailey",
      },
      {
        label: "UNESCO: Durham Castle and Cathedral",
        url: "https://whc.unesco.org/en/list/370/",
      },
    ],
  },
  {
    id: "elvet-claypath",
    title: "Elvet / Claypath",
    copy:
      "Elvet is across Elvet Bridge from the cathedral. Try the Dun Cow, the Half Moon, and the Swan & Three Cygnets when the Bailey pubs are full. Colpitts and the station are to the west, for the walk home.",
    kind: "modern",
    anchorLandmarkIds: ["dun-cow", "elvet-bridge", "colpitts", "durham-station"],
    colourToken: "river",
    radiusKm: 0.55,
    sources: [
      {
        label: "Wikipedia: Elvet",
        url: "https://en.wikipedia.org/wiki/Elvet",
      },
      {
        label: "Wikipedia: Elvet Bridge",
        url: "https://en.wikipedia.org/wiki/Elvet_Bridge",
      },
    ],
  },
];
