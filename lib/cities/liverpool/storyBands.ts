// Liverpool Place-story corridors — same StoryBand shape as London
// (lib/storyBands.ts). Anchors are Liverpool landmark ids from
// lib/cities/liverpool/landmarks.ts; selected via storyBandsForCity.
// Match-day copy is logistics framing only — no tribal football bait.

import type { StoryBand } from "@/lib/storyBands";

export const liverpoolStoryBands: StoryBand[] = [
  {
    id: "match-day-anfield",
    title: "Match day at Anfield",
    copy:
      "On match days the streets around Anfield and Goodison, such as Walton Breck and Oakfield, fill up before kick-off. The Sandon, the Arkles, the Park, the Albert, and the Twelfth Man are all close to Anfield. Check the kick-off time and your last train before you settle in.",
    kind: "modern",
    anchorLandmarkIds: ["anfield-stadium", "goodison-park"],
    colourToken: "amber",
    radiusKm: 0.85,
    sources: [
      {
        label: "Wikipedia: Anfield",
        url: "https://en.wikipedia.org/wiki/Anfield",
      },
      {
        label: "Merseyrail: network map",
        url: "https://www.merseyrail.org/plan-your-journey/network-map/",
      },
    ],
  },
  {
    id: "ropewalks-baltic",
    title: "Ropewalks / Baltic Triangle",
    copy:
      "South of Lime Street, the Ropewalks warehouse streets spill into the Baltic Triangle's brewery and late-bar quarter. You can walk it all in a night: Bold Street, the Dispensary, then down toward Albert Dock and the Baltic Fleet.",
    kind: "modern",
    anchorLandmarkIds: [
      "ropewalks",
      "baltic-triangle",
      "albert-dock",
      "roscoe-head",
    ],
    colourToken: "brass",
    radiusKm: 0.75,
    sources: [
      {
        label: "Wikipedia: Ropewalks, Liverpool",
        url: "https://en.wikipedia.org/wiki/Ropewalks,_Liverpool",
      },
      {
        label: "Wikipedia: Baltic Triangle",
        url: "https://en.wikipedia.org/wiki/Baltic_Triangle",
      },
    ],
  },
  {
    id: "victorian-opulence",
    title: "Victorian tiled giants",
    copy:
      "Liverpool's late-Victorian and Edwardian gin palaces, the Philharmonic Dining Rooms, The Vines, and The Crown, still show the tiled opulence of the city's shipping boom. They're on Hope Street and Lime Street, not far from the station.",
    kind: "civic",
    anchorLandmarkIds: [
      "philharmonic-dining-rooms",
      "the-vines",
      "the-crown",
      "lime-street",
      "roscoe-head",
    ],
    colourToken: "brick",
    radiusKm: 0.55,
    sources: [
      {
        label: "British Listed Buildings: Philharmonic Hotel",
        url: "https://britishlistedbuildings.co.uk/101207638-philharmonic-hotel-liverpool",
      },
      {
        label: "British Listed Buildings: The Vines",
        url: "https://britishlistedbuildings.co.uk/101355108-the-vines-public-house-liverpool",
      },
    ],
  },
];
