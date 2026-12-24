type VibesWalkStop = {
  id: string;
  name: string;
  drink: string | null;
  priceGbp: number;
  imageUrl: string | null;
};

export type VibesWalk = {
  id: string;
  tab: string;
  name: string;
  area: string;
  /** Street minutes between the stops, or null when a leg has no measured walk. */
  walkMinutes: number | null;
  stops: VibesWalkStop[];
};
