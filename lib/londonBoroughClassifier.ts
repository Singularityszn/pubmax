type Geometry = { type: "Polygon" | "MultiPolygon"; coordinates: number[][][] | number[][][][] };
export type BoroughBoundaryCollection = {
  features: Array<{ properties: { name: string }; geometry: Geometry }>;
};
