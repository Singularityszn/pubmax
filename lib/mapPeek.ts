import type { CompactVenueAnchor } from "@/lib/venueAnchorPresentation";

/** Past this the figure is a guess about a long trip, so the walk is left off. */
export const MAP_PEEK_MAX_WALK_MINUTES = 30;

type MapPeekAnswer = {
  venueId: string;
  name: string;
  priceGbp: number;
  /** The figure as List view's row prints it: "£X" for the pint default and
   *  for an anchor's own figure, and "<category> · £X" for any other lens
   *  figure, so a cocktail answer never reads as a pint. */
  priceLabel: string;
  /** The anchor the figure belongs to, as List view's row wears it, or null.
   *  Its provenance is spoken in the card's accessible name. */
  anchor: CompactVenueAnchor | null;
  /** What the card prints above the figure, so a set-lunch or a
   *  cocktail figure never reads as the pint answer: the anchor's label, the
   *  lens category, or null for a pint. */
  lineLabel: string | null;
  /** The bare figure, "£X", which the card never shortens. */
  figureLabel: string;
  isPub: boolean;
  /** Whole walking minutes from the reader's own fix, or null without one. */
  walkMinutes: number | null;
};

/**
 * Loading: the current viewport data or projection is pending, or the active
 * lens has not yet read its prices, so no claim is made. None: the reads are
 * complete and nothing in view carries a price. Unread includes a settled
 * failed or incomplete viewport read and a degraded lens index. Partial is
 * the lens index's incomplete read (lib/mapExperienceLens.ts). Neither is
 * "none". Every state keeps the card's footprint, because a card that appears
 * late moves every control above it.
 */
export type MapPeekModel =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "none" }
  | { status: "unread" }
  | { status: "partial" }
  | { status: "answer"; answer: MapPeekAnswer };
