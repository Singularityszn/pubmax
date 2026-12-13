/**
 * E2e specs that drive Pint Drop / community sheet state need a curated pub with
 * no published price. `__tests__/communitySheetFixture.test.ts` fails if it gains one.
 */
export const COMMUNITY_SHEET_FIXTURE_VENUE_ID = "venue-ll7eql";

export const COMMUNITY_SHEET_FIXTURE_VENUE_NAME = "Freemasons Arms";

export const COMMUNITY_SHEET_FIXTURE_MAP_PATH = `/map?sel=${COMMUNITY_SHEET_FIXTURE_VENUE_ID}`;
