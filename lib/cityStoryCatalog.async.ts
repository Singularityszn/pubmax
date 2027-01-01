import { getCity, type CityId } from "@/lib/cities";
import type { CuratedCrawl } from "@/lib/curatedCrawls";
import type { Landmark } from "@/lib/landmarks";
import type { StoryBand } from "@/lib/storyBands";

type Catalog = {
  crawls: () => Promise<CuratedCrawl[]>;
  landmarks: () => Promise<Landmark[]>;
  bands: () => Promise<StoryBand[]>;
};

const noStories: Catalog = { crawls: async () => [], landmarks: async () => [], bands: async () => [] };

// Keep imports separate so a failed pack does not hide the other two.
const catalogs: Record<CityId, Catalog> = {
  manchester: {
    crawls: async () => (await import("@/lib/cities/manchester/curatedCrawls")).manchesterCuratedCrawls,
    landmarks: async () => (await import("@/lib/cities/manchester/landmarks")).manchesterLandmarks,
    bands: async () => (await import("@/lib/cities/manchester/storyBands")).manchesterStoryBands,
  },
  glasgow: {
    crawls: async () => (await import("@/lib/cities/glasgow/curatedCrawls")).glasgowCuratedCrawls,
    landmarks: async () => (await import("@/lib/cities/glasgow/landmarks")).glasgowLandmarks,
    bands: async () => (await import("@/lib/cities/glasgow/storyBands")).glasgowStoryBands,
  },
  oxford: {
    crawls: async () => (await import("@/lib/cities/oxford/curatedCrawls")).oxfordCuratedCrawls,
    landmarks: async () => (await import("@/lib/cities/oxford/landmarks")).oxfordLandmarks,
    bands: async () => (await import("@/lib/cities/oxford/storyBands")).oxfordStoryBands,
  },
  liverpool: {
    crawls: async () => (await import("@/lib/cities/liverpool/curatedCrawls")).liverpoolCuratedCrawls,
    landmarks: async () => (await import("@/lib/cities/liverpool/landmarks")).liverpoolLandmarks,
    bands: async () => (await import("@/lib/cities/liverpool/storyBands")).liverpoolStoryBands,
  },
  cambridge: {
    crawls: async () => (await import("@/lib/cities/cambridge/curatedCrawls")).cambridgeCuratedCrawls,
    landmarks: async () => (await import("@/lib/cities/cambridge/landmarks")).cambridgeLandmarks,
    bands: async () => (await import("@/lib/cities/cambridge/storyBands")).cambridgeStoryBands,
  },
  durham: {
    crawls: async () => (await import("@/lib/cities/durham/curatedCrawls")).durhamCuratedCrawls,
    landmarks: async () => (await import("@/lib/cities/durham/landmarks")).durhamLandmarks,
    bands: async () => (await import("@/lib/cities/durham/storyBands")).durhamStoryBands,
  },
  bristol: {
    crawls: async () => (await import("@/lib/cities/bristol/curatedCrawls")).bristolCuratedCrawls,
    landmarks: async () => (await import("@/lib/cities/bristol/landmarks")).bristolLandmarks,
    bands: async () => (await import("@/lib/cities/bristol/storyBands")).bristolStoryBands,
  },
  london: {
    crawls: async () => (await import("@/lib/curatedCrawls")).curatedCrawls,
    landmarks: async () => (await import("@/lib/landmarks")).landmarks,
    bands: async () => (await import("@/lib/storyBands")).STORY_BANDS,
  },
  bath: noStories,
  birmingham: noStories,
  leeds: noStories,
  llandudno: noStories,
};

export async function curatedCrawlsForCityAsync(city?: string | null): Promise<CuratedCrawl[]> {
  return catalogs[getCity(city).id].crawls();
}

export async function landmarksForCityAsync(city?: string | null): Promise<Landmark[]> {
  return catalogs[getCity(city).id].landmarks();
}

export async function storyBandsForCityAsync(city?: string | null): Promise<StoryBand[]> {
  return catalogs[getCity(city).id].bands();
}
