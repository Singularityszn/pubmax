import type { CategoryPriceIndexStatus } from "@/lib/mapExperienceLens";
import { getCity } from "@/lib/cities";
import { formatGbp } from "@/lib/formatGbp";
import { priceBandLegendLabel, priceBandThresholdsFor, type PriceBandArea } from "@/lib/priceBand";
import {
  SPOONS_VALUE_BANDS,
  SPOONS_VALUE_LENS_LABEL,
  SPOONS_VALUE_RESPONSIBLE_LINE,
  SPOONS_VALUE_UNRANKED_KEY_LABEL,
  spoonsValueBucket,
  spoonsValueMapKeyRow,
  type SpoonsValueBand,
} from "@/lib/spoonsValue";
import type {
  MapRenderedPriceBand,
  MapRenderedPriceBucket,
  MapRenderedPriceMeaning,
  MapRenderedState,
} from "@/lib/mapRenderedState";

export type MapPriceLegendRow = {
  label: string;
  // The code in front of the row. Money symbols for a money band, and the
  // lens's own words for a band that is not money: a units count wearing a
  // pound sign is the defect this column exists to make visible.
  symbol: "£" | "££" | "£££" | "?" | "More" | "Usual" | "Less";
  tone: "green" | "amber" | "red" | "grey";
};

export type MapKeyEntry = {
  id: string;
  label: string;
  detail: string;
  colour?: string;
};

/**
 * How the key explains a cluster disc: its note, and the figure its sample disc
 * wears. The sample is a price only where a disc on the map can print one, so
 * the key never shows a figure no cluster can.
 */
type MapKeyCluster = {
  note: string;
  sample: string;
  /** Whether the sample figure is a price, so it wears a band's ink the way a
   *  priced disc's figure does. A count stays in ink. */
  samplePriced: boolean;
};

export type MapPriceLegendModel = {
  rows: MapPriceLegendRow[];
  /** What the rows do not cover: pins in this view that another area's limits colour. */
  otherLimits: string | null;
  /** Whether a maximum-pint-price cap belongs beside this key. */
  priceCapFilter: boolean;
  ariaLabel: string;
  title: string;
  hint: string;
  cluster: MapKeyCluster | null;
  shapes: MapKeyEntry[];
  marks: MapKeyEntry[];
  routeMarks: MapKeyEntry[];
  noAlcoholNote: string | null;
};

type MapPriceLegendMapState = {
  renderedState: MapRenderedState;
};

export type MapPriceLegendContext = (
  | {
      kind: "default";
    }
  | {
      kind: "drink";
      label: string;
      noun: string;
      status: CategoryPriceIndexStatus;
    }
  | {
      kind: "food";
    }
  | {
      kind: "spoons";
      /** The units the most pubs hand over for the budget, in milliunits. */
      modalMilliunits: number;
    }
) &
  MapPriceLegendMapState;

// A cluster is a NEUTRAL disc (owner decision 16 Oct 2026): its ring carries
// no band, and the one colour on it is its figure's own band. A priced disc
// shows the cheapest price in that price's band colour and its venue count
// under it; a disc with no listed pint prints its count.
const PRICE_CLUSTER_NOTE =
  "Pubs close together share a circle. It shows the cheapest pint and how many places.";

// Where no pub lists a PINT price on a disc (a drink view, or a map of non-pub
// venues only), the disc says its count.
const COUNT_CLUSTER_NOTE =
  "The number is how many places are here. Zoom in to see them.";

const SPOONS_CLUSTER_NOTE =
  "The number is how many places are here. Zoom in to see each pub.";

const SPOONS_EMPTY_CLUSTER_NOTE =
  "No ranked pubs here. The number is how many places are here.";

const FOOD_CLUSTER_NOTE =
  "The number is how many places are here.";

const PRICE_CLUSTER: MapKeyCluster = { note: PRICE_CLUSTER_NOTE, sample: "£4.00", samplePriced: true };

function countCluster(note: string): MapKeyCluster {
  return { note, sample: "12", samplePriced: false };
}

const MAP_SHAPES: MapKeyEntry[] = [
  {
    id: "pub-drink",
    label: "Pint, wine, cocktail or spirit glass",
    detail:
      "Pub. Dots by the price: one is cheap, three is expensive.",
  },
  { id: "bar", label: "Coupe glass", detail: "Bar." },
  { id: "late-food", label: "Skewer", detail: "Late food." },
  { id: "restaurant", label: "Fork", detail: "Restaurant." },
  {
    id: "base-pub",
    label: "Hollow circle and dot",
    detail: "Pub with no price yet.",
  },
  {
    id: "landmark",
    label: "Brass pictogram",
    detail: "Landmark, not a pub.",
  },
];

const MAP_MARKS: [MapKeyEntry, ...MapKeyEntry[]] = [
  {
    id: "your-location",
    label: "Blue centre with a pulse",
    detail: "Your approximate location.",
  },
  {
    id: "tonight-opportunity",
    label: "Amber point with a blue halo",
    detail: "Event tonight.",
  },
  {
    id: "pint-drop",
    label: "Blue ring",
    detail: "Someone logged a price here.",
  },
  { id: "quiz", label: "Amber ring", detail: "Quiz on tonight." },
  { id: "sport", label: "Bright blue ring", detail: "Live sport shown here." },
  { id: "deal", label: "Bright brass ring", detail: "Deal on tonight." },
  { id: "music", label: "Dark blue ring", detail: "Live music tonight." },
  {
    id: "public-listing",
    label: "Thin brass ring",
    detail: "Pub from a pub guide.",
  },
  {
    id: "base-selected",
    label: "Single selection ring",
    detail: "Pub you selected, no price yet.",
  },
  {
    // A selection reads in ink, never coral: a solid ink pill, or two ink
    // rings round a glass that is not a pill (components/map/canvas/buildScene.ts).
    id: "selected",
    label: "Solid price pill or double ring",
    detail: "Pub you selected.",
  },
];

const ROUTE_MARKS: MapKeyEntry[] = [
  {
    id: "crawl-stop",
    label: "Numbered dark circle",
    detail: "Stop in your crawl.",
  },
  {
    id: "walking-route",
    label: "Solid line",
    detail: "Walking route along roads.",
    colour: "var(--route-line)",
  },
  {
    id: "straight-route",
    label: "Dashed line",
    detail: "Straight line. No street route.",
    colour: "var(--route-line)",
  },
  {
    id: "leg-time",
    label: "Small time bubble",
    detail: "Minutes on foot. ~ means a straight-line estimate.",
  },
  {
    id: "chosen-way",
    label: "Dotted line, then a coloured line",
    detail: "Your way to the next stop. Dots are walking. Colours are TfL lines.",
    colour: "var(--route-line)",
  },
];

const NO_ALCOHOL_NOTE =
  "No-alcohol shows alcohol-free and soft drink prices. Grey means no price.";

// The band rows print the thresholds lib/priceBand.ts cut, never a typed
// figure, so the legend and the pin cannot name two different £s.
function priceRows(noun: string, area?: PriceBandArea): MapPriceLegendRow[] {
  return [
    { label: priceBandLegendLabel("cheap", area), symbol: "£", tone: "green" },
    { label: priceBandLegendLabel("average", area), symbol: "££", tone: "amber" },
    { label: priceBandLegendLabel("expensive", area), symbol: "£££", tone: "red" },
    {
      label: `No ${noun} price`,
      symbol: "?",
      tone: "grey",
    },
  ];
}

/**
 * The four band-colour rows the first-map orientation beat teaches.
 * Reuses the default pint vocabulary so the tour, MapKey, and the Layers
 * price cap never invent separate labels for the same colours.
 */
export function orientationLegendRows(area?: PriceBandArea): readonly MapPriceLegendRow[] {
  return priceRows("pint", area);
}

/** Title shown on the one-shot first-map orientation beat. */
export const ORIENTATION_LEGEND_TITLE = "Pint price colours";

function renderedRows(
  rows: MapPriceLegendRow[],
  bands: readonly MapRenderedPriceBand[],
  meaning?: MapRenderedPriceMeaning,
): MapPriceLegendRow[] {
  const renderedBuckets = new Set(
    bands
      .filter((band) => meaning === undefined || band.meaning === meaning)
      .map((band) => band.bucket),
  );
  return rows.filter((_, bucket) =>
    renderedBuckets.has(bucket as MapRenderedPriceBucket),
  );
}

/** Two other areas can each be named. A wider view gets one line for all of them. */
function otherLimitsNote(
  area: PriceBandArea,
  others: readonly PriceBandArea[],
): string | null {
  if (others.length === 0) return null;
  if (others.length > 2) return "Other places have their own limits. Zoom in to see them.";
  return others
    .map((other) => {
      const place = other?.city ? `In ${getCity(other.city).displayName}` : `Outside ${getCity(area?.city).displayName}`;
      const { cheapMaxGbp, averageMaxGbp } = priceBandThresholdsFor(other);
      return `${place}, the colours change at ${formatGbp(cheapMaxGbp)} and ${formatGbp(averageMaxGbp)}.`;
    })
    .join(" ");
}

function mixedPriceRows(area?: PriceBandArea): MapPriceLegendRow[] {
  return [
    {
      label: `${priceBandLegendLabel("cheap", area)}; low for its type`,
      symbol: "£",
      tone: "green",
    },
    {
      label: `${priceBandLegendLabel("average", area)}; middle for its type`,
      symbol: "££",
      tone: "amber",
    },
    {
      label: `${priceBandLegendLabel("expensive", area)}; high for its type`,
      symbol: "£££",
      tone: "red",
    },
    {
      label: "No price",
      symbol: "?",
      tone: "grey",
    },
  ];
}

function typeRelativePriceRows(): MapPriceLegendRow[] {
  return [
    {
      label: "Low for its type",
      symbol: "£",
      tone: "green",
    },
    {
      label: "Middle for its type",
      symbol: "££",
      tone: "amber",
    },
    {
      label: "High for its type",
      symbol: "£££",
      tone: "red",
    },
    {
      label: "No price",
      symbol: "?",
      tone: "grey",
    },
  ];
}

function mixedRenderedRows(
  bands: readonly MapRenderedPriceBand[],
  area?: PriceBandArea,
): MapPriceLegendRow[] {
  const pintRows = priceRows("pint", area);
  const typeRelativeRows = typeRelativePriceRows();
  const mixedRows = mixedPriceRows(area);
  const pairs = new Set(
    bands.map((band) => `${band.meaning}:${band.bucket}`),
  );

  return ([0, 1, 2, 3] as const).flatMap((bucket) => {
    const hasPintMeaning = pairs.has(`pint:${bucket}`);
    const hasTypeRelativeMeaning = pairs.has(`type-relative:${bucket}`);
    const row = hasPintMeaning && hasTypeRelativeMeaning
      ? mixedRows[bucket]
      : hasPintMeaning
        ? pintRows[bucket]
        : hasTypeRelativeMeaning
          ? typeRelativeRows[bucket]
          : undefined;
    return row ? [row] : [];
  });
}

function renderedBuckets(
  bands: readonly MapRenderedPriceBand[],
): MapRenderedPriceBucket[] {
  return Array.from(new Set(bands.map((band) => band.bucket))).sort(
    (left, right) => left - right,
  );
}

type MapKeyDeclarations = Pick<
  MapPriceLegendModel,
  "otherLimits" | "cluster" | "shapes" | "marks" | "routeMarks" | "noAlcoholNote" | "priceCapFilter"
>;

function declaredLegend(
  legend: Pick<MapPriceLegendModel, "rows" | "ariaLabel" | "title" | "hint">,
  declarations: Partial<MapKeyDeclarations>,
): MapPriceLegendModel {
  return {
    ...legend,
    otherLimits: null,
    priceCapFilter: true,
    cluster: null,
    shapes: [],
    marks: [],
    routeMarks: [],
    noAlcoholNote: null,
    ...declarations,
  };
}

function mapMarks(
  provisionalDetail: string,
  storyColour: string | null,
): MapKeyEntry[] {
  return [
    MAP_MARKS[0],
    {
      id: "provisional",
      label: "Small blue dot beside a pin",
      detail: provisionalDetail,
    },
    ...MAP_MARKS.slice(1),
    ...(storyColour
      ? [
          {
            id: "story-band",
            label: "Coloured ring",
            detail: "Pub in the story you chose.",
            colour: storyColour,
          },
        ]
      : []),
  ];
}

function routeMarks(storyColour: string | null): MapKeyEntry[] {
  return [
    ...ROUTE_MARKS,
    ...(storyColour
      ? [
          {
            id: "story-corridor",
            label: "Broad translucent line",
            detail:
              "Landmarks in the story you chose.",
            colour: storyColour,
          },
        ]
      : []),
  ];
}

function drinkHint(
  drink: string,
  status: CategoryPriceIndexStatus,
  hasKnownBand: boolean,
): string {
  if (status === "idle" || status === "loading") {
    if (hasKnownBand) {
      return `Loading… Grey means no price yet.`;
    }
    return `Loading…`;
  }
  if (status === "degraded") {
    if (hasKnownBand) {
      return `Couldn't refresh ${drink} prices. Some may be missing.`;
    }
    return `Couldn't load ${drink} prices.`;
  }
  if (status === "partial") {
    return `Colours show ${drink} prices. Some are missing.`;
  }
  return `Colours show ${drink} prices. Grey means no price.`;
}

function drinkCluster(
  drink: string,
  status: CategoryPriceIndexStatus,
  buckets: readonly MapRenderedPriceBucket[],
): MapKeyCluster | null {
  if (buckets.length === 0) return null;
  if (buckets.some((bucket) => bucket !== 3)) return countCluster(COUNT_CLUSTER_NOTE);
  if (status === "degraded") {
    return countCluster(
      `Couldn't load ${drink} prices. The number is how many places are here.`,
    );
  }
  return countCluster(
    `No ${drink} prices here. The number is how many places are here.`,
  );
}

/**
 * A disc prints a price only where a pin in the scene says one
 * (`clusterPrices`), so a coloured map with no sayable price (type-relative
 * bands only, or pubs painted by a demo seed) has discs that print counts.
 */
function defaultCluster(
  buckets: readonly MapRenderedPriceBucket[],
  clusterPrices: boolean,
): MapKeyCluster | null {
  if (buckets.length === 0) return null;
  if (buckets.some((bucket) => bucket !== 3)) {
    return clusterPrices ? PRICE_CLUSTER : countCluster(COUNT_CLUSTER_NOTE);
  }
  return countCluster(
    "No prices here. The number is how many places are here.",
  );
}

/**
 * The rows the Spoons value lens earns: its own three bands, each carrying the
 * number it was cut at, plus one row for the pubs the ranking says nothing
 * about. Only the bands the map is actually drawing are printed, the way every
 * other kind here reads its rows off the rendered state.
 */
function spoonsRenderedRows(
  bands: readonly MapRenderedPriceBand[],
  modalMilliunits: number,
): MapPriceLegendRow[] {
  const drawn = new Set(
    bands.flatMap((band) => (band.meaning === "spoons" ? [band.bucket] : [])),
  );
  // The same direction the price bands read in: the green end is the one that
  // gives you more for the money. lib/spoonsValue.ts owns the hue itself for
  // every surface that paints a swatch.
  const TONES: Readonly<Record<SpoonsValueBand, MapPriceLegendRow["tone"]>> = {
    above: "green",
    typical: "amber",
    below: "red",
  };
  const rows: MapPriceLegendRow[] = SPOONS_VALUE_BANDS.flatMap((band) => {
    if (!drawn.has(spoonsValueBucket(band))) return [];
    const row = spoonsValueMapKeyRow(band, modalMilliunits);
    return [{ label: row.label, symbol: row.code, tone: TONES[band] }];
  });
  return drawn.has(3)
    ? [
        ...rows,
        {
          label: SPOONS_VALUE_UNRANKED_KEY_LABEL,
          symbol: "?" as const,
          tone: "grey" as const,
        },
      ]
    : rows;
}

export function mapPriceLegend(
  context: MapPriceLegendContext,
  area?: PriceBandArea,
  otherAreas: readonly PriceBandArea[] = [],
): MapPriceLegendModel {
  const { priceBands, storyColour, clusterPrices } = context.renderedState;
  const priceBuckets = renderedBuckets(priceBands);
  const otherLimits = priceBands.some((band) => band.meaning === "pint" && band.bucket !== 3)
    ? otherLimitsNote(area, otherAreas)
    : null;
  if (context.kind === "spoons") {
    const rows = spoonsRenderedRows(priceBands, context.modalMilliunits);
    const hasRankedBand = rows.some((row) => row.symbol !== "?");
    return declaredLegend(
      {
        rows,
        ariaLabel: `${SPOONS_VALUE_LENS_LABEL} key`,
        title: `${SPOONS_VALUE_LENS_LABEL} key`,
        // WHAT THE COLOUR MEANS, AND WHAT IT DOES NOT. The figure is units in
        // a £10 round somebody else costed off a Wetherspoon menu, so the key
        // says so rather than letting a green pin read as a cheap pint.
        hint: `Colours show units for £10 at each Wetherspoon, not pint prices. ${SPOONS_VALUE_RESPONSIBLE_LINE}`,
      },
      {
        // The cap chips filter on PINT PRICE, which is not what these pins are
        // painted by, so the key does not offer them under this lens.
        priceCapFilter: false,
        cluster:
          rows.length === 0
            ? null
            : countCluster(
                hasRankedBand ? SPOONS_CLUSTER_NOTE : SPOONS_EMPTY_CLUSTER_NOTE,
              ),
        shapes: MAP_SHAPES,
        marks: mapMarks(
          "Someone logged a price here.",
          storyColour,
        ),
        routeMarks: routeMarks(storyColour),
        noAlcoholNote: null,
      },
    );
  }
  if (context.kind === "food") {
    return declaredLegend(
      {
        rows: priceBuckets.includes(3)
          ? [
              {
                label: "Food places",
                symbol: "?" as const,
                tone: "grey" as const,
              },
            ]
          : [],
        ariaLabel: "Food map key",
        title: "Food view",
        hint:
          "Open a place to see menu prices.",
      },
      {
        cluster:
          priceBuckets.length === 0 ? null : countCluster(FOOD_CLUSTER_NOTE),
        shapes: MAP_SHAPES,
        marks: mapMarks(
          "Someone logged a price here.",
          storyColour,
        ),
        routeMarks: routeMarks(storyColour),
        noAlcoholNote: null,
      },
    );
  }
  if (context.kind === "drink") {
    const drink = context.noun.toLowerCase();
    const hasKnownBand = priceBuckets.some((bucket) => bucket !== 3);
    const unreadable =
      context.status === "degraded" && !hasKnownBand;
    const rows = renderedRows(priceRows(drink, area), priceBands);
    return declaredLegend(
      {
        rows: unreadable ? rows.slice(-1) : rows,
        ariaLabel: unreadable
          ? `${context.label} price colour key, unavailable`
          : `${context.label} price colour key`,
        title: unreadable
          ? `${context.label} prices unavailable`
          : `${context.label} prices`,
        hint: drinkHint(drink, context.status, hasKnownBand),
      },
      {
        otherLimits,
        cluster: drinkCluster(
          drink,
          context.status,
          priceBuckets,
        ),
        shapes: MAP_SHAPES,
        marks: mapMarks(
          "Someone logged a price here.",
          storyColour,
        ),
        routeMarks: routeMarks(storyColour),
        noAlcoholNote:
          context.label === "No-alcohol" ? NO_ALCOHOL_NOTE : null,
      },
    );
  }
  const hasPintPrices = priceBands.some(
    (band) => band.meaning === "pint",
  );
  const usesTypeRelativeMeaning = priceBands.some(
    (band) => band.meaning === "type-relative",
  );
  if (hasPintPrices && !usesTypeRelativeMeaning) {
    return declaredLegend(
      {
        rows: renderedRows(priceRows("pint", area), priceBands, "pint"),
        ariaLabel: "Pint prices",
        title: "Pint prices",
        hint: "Show pubs at or under this pint price.",
      },
      {
        otherLimits,
        cluster: defaultCluster(priceBuckets, clusterPrices),
        shapes: MAP_SHAPES,
        marks: mapMarks(
          "Someone logged a price here.",
          storyColour,
        ),
        routeMarks: routeMarks(storyColour),
        noAlcoholNote: NO_ALCOHOL_NOTE,
      },
    );
  }
  if (usesTypeRelativeMeaning && !hasPintPrices) {
    return declaredLegend(
      {
        rows: renderedRows(
          typeRelativePriceRows(),
          priceBands,
          "type-relative",
        ),
        ariaLabel: "Price key by type of place",
        title: "Prices",
        hint: "Low, middle or high for its type of place.",
      },
      {
        cluster: defaultCluster(priceBuckets, clusterPrices),
        shapes: MAP_SHAPES,
        marks: mapMarks(
          "Someone logged a price here.",
          storyColour,
        ),
        routeMarks: routeMarks(storyColour),
        noAlcoholNote: NO_ALCOHOL_NOTE,
      },
    );
  }
  if (!hasPintPrices && !usesTypeRelativeMeaning) {
    return declaredLegend(
      {
        rows: [],
        ariaLabel: "Map price colour key",
        title: "Map price key",
        hint: "No prices here.",
      },
      {
        cluster: null,
        shapes: MAP_SHAPES,
        marks: mapMarks(
          "Someone logged a price here.",
          storyColour,
        ),
        routeMarks: routeMarks(storyColour),
        noAlcoholNote: NO_ALCOHOL_NOTE,
      },
    );
  }
  return declaredLegend(
    {
      rows: mixedRenderedRows(priceBands, area),
      ariaLabel:
        "Price key: pints, and other places by type",
      title: "Pints and other prices",
      hint:
        "Pubs use pint prices. Other places are low, middle or high for their type.",
    },
    {
      otherLimits,
      cluster: defaultCluster(priceBuckets, clusterPrices),
      shapes: MAP_SHAPES,
      marks: mapMarks(
        "Someone logged a price here.",
        storyColour,
      ),
      routeMarks: routeMarks(storyColour),
      noAlcoholNote: NO_ALCOHOL_NOTE,
    },
  );
}
