// Manchester Place-story corridors — same StoryBand shape as London
// (lib/storyBands.ts). Anchors are Manchester landmark ids from
// lib/cities/manchester/landmarks.ts; selected via storyBandsForCity.

import type { StoryBand } from "@/lib/storyBands";

export const manchesterStoryBands: StoryBand[] = [
  {
    id: "northern-quarter",
    title: "Northern Quarter crawl",
    copy:
      "The Northern Quarter grew from the old Smithfield markets and warehouse streets of central Manchester. Oldham Street, Tib Street, and the streets around Afflecks have independent pubs, music venues, and late bars.",
    kind: "modern",
    anchorLandmarkIds: ["afflecks", "castle-hotel", "piccadilly-gardens"],
    colourToken: "amber",
    radiusKm: 0.55,
    sources: [
      {
        label: "Wikipedia: Northern Quarter, Manchester",
        url: "https://en.wikipedia.org/wiki/Northern_Quarter,_Manchester",
      },
    ],
  },
  {
    id: "castlefield-canal",
    title: "Castlefield / canal basin",
    copy:
      "Castlefield has the site of the Roman fort, Mamucium, the Bridgewater Canal, and the railway viaducts. The canal basin pubs sit under the iron bridges, a short walk from Deansgate and the Briton's Protection.",
    kind: "industrial",
    anchorLandmarkIds: [
      "castlefield-basin",
      "britons-protection",
      "john-rylands-library",
      "peveril-of-the-peak",
    ],
    colourToken: "river",
    radiusKm: 0.7,
    sources: [
      {
        label: "Wikipedia: Castlefield",
        url: "https://en.wikipedia.org/wiki/Castlefield",
      },
      {
        label: "Historic England: Manchester historic pub walk",
        url: "https://historicengland.org.uk/campaigns/visit/walking-tours/historic-pub-walks-north-west-england/manchester/",
      },
    ],
  },
  {
    id: "oxford-road-strip",
    title: "Oxford Road student strip",
    copy:
      "Oxford Road runs south from the city-centre stations to the universities, with student pubs, music venues, and late bars along the way. The Lass O'Gowrie, Sandbar, and the Salutation have been student pubs for years.",
    kind: "modern",
    anchorLandmarkIds: ["peveril-of-the-peak", "circus-tavern", "piccadilly-gardens"],
    colourToken: "brass",
    radiusKm: 0.85,
    sources: [
      {
        label: "Wikipedia: Oxford Road, Manchester",
        url: "https://en.wikipedia.org/wiki/Oxford_Road,_Manchester",
      },
    ],
  },
];
