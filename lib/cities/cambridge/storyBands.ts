// Cambridge Place-story corridors — same StoryBand shape as London
// (lib/storyBands.ts). Anchors are Cambridge landmark ids from
// lib/cities/cambridge/landmarks.ts; selected via storyBandsForCity.
// Deep link: ?band=king-street-run

import type { StoryBand } from "@/lib/storyBands";

export const cambridgeStoryBands: StoryBand[] = [
  {
    id: "king-street-run",
    title: "King Street Run",
    copy:
      "The King Street Run is an old Cambridge student crawl, raced against the clock along the pubs of King Street. You can walk the same pubs, from St Radegund to the Cambridge Brew House, at your own pace.",
    kind: "modern",
    anchorLandmarkIds: [
      "st-radegund",
      "king-street-run-pub",
      "champion-of-the-thames",
      "the-eagle",
    ],
    colourToken: "amber",
    radiusKm: 0.45,
    sources: [
      {
        label: "Wikipedia: King Street Run",
        url: "https://en.wikipedia.org/wiki/King_Street_Run",
      },
      {
        label: "Wikipedia: The Eagle, Cambridge",
        url: "https://en.wikipedia.org/wiki/The_Eagle,_Cambridge",
      },
    ],
  },
  {
    id: "mill-road",
    title: "Mill Road",
    copy:
      "Mill Road runs east from near the station to Romsey. It has independent food, late bars, and pubs such as the Devonshire Arms, Live & Let Live, and the Empress. Good for a second night, away from the tourists.",
    kind: "modern",
    anchorLandmarkIds: ["mill-road", "cambridge-station"],
    colourToken: "brass",
    radiusKm: 0.7,
    sources: [
      {
        label: "Wikipedia: Mill Road, Cambridge",
        url: "https://en.wikipedia.org/wiki/Mill_Road,_Cambridge",
      },
      {
        label: "Network Rail: Cambridge",
        url: "https://www.networkrail.co.uk/stations/cambridge/",
      },
    ],
  },
  {
    id: "quayside",
    title: "Quayside / the Backs",
    copy:
      "Quayside and the Backs follow the River Cam past the colleges. There are punts, bridges, and riverside pubs from the Pickerel to the Anchor and the Mill. King Street is a short walk away.",
    kind: "modern",
    anchorLandmarkIds: ["quayside", "the-backs"],
    colourToken: "river",
    radiusKm: 0.6,
    sources: [
      {
        label: "Wikipedia: The Backs",
        url: "https://en.wikipedia.org/wiki/The_Backs",
      },
      {
        label: "Wikipedia: River Cam",
        url: "https://en.wikipedia.org/wiki/River_Cam",
      },
    ],
  },
];
