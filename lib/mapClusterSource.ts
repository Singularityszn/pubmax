// The clustering the map's `pubs` source is created with
// (components/map/canvas/buildScene.ts). The opening preview reads the same
// figures on the server, so they live in a leaf that pulls no scene in.

/**
 * Last zoom at which the pubs source still aggregates (MapLibre clusters up to
 * AND INCLUDING this value). See the PIN_MIN_ZOOM note in buildScene.ts.
 */
export const CLUSTER_MAX_ZOOM = 13;

// Supercluster grouping radius in screen pixels: two diameters of the widest
// cluster disc this scene draws (CLUSTER_MAX_RADIUS_PX, ring and casing
// included). The radius spaces the discs on the ground, and the map opens
// tilted, which draws the far ones closer together on screen while each disc
// keeps its size. One diameter of margin let them overlap there.
export const CLUSTER_RADIUS_PX = 88;

/**
 * What a cluster's `minPrice` reads when none of its pubs says a price. The
 * reduce in buildScene's clusterProperties is a `min`, which has no "nothing"
 * to start from, so a silent pub contributes this instead and a cluster still
 * at this figure prints its count.
 */
export const CLUSTER_PRICE_NONE = 9999;

/**
 * What a cluster's `minPriceKey` reads when none of its pubs says a price: past
 * every real key, and 9 in its last digit, which is no band.
 */
export const CLUSTER_PRICE_KEY_NONE = 99_999_999;
