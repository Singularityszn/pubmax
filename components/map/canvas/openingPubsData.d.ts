declare module "virtual:opening-pubs-data" {
  type PackedOpeningFeature = readonly [
    id: string,
    name: string,
    lng: number,
    lat: number,
    bucket: number,
    iconIdx: number,
    kindIdx: number,
    drinkKindIdx: number,
    entranceSeed: number,
    fairPence: number | null,
    priceLabel: string | null,
    clusterPrice: number | null,
    figureGbp: number | null,
    flags: number,
  ];
  const data: {
    readonly icons: readonly string[];
    readonly kinds: readonly string[];
    readonly drinkKinds: readonly string[];
    readonly features: readonly PackedOpeningFeature[];
  };
  export default data;
}
