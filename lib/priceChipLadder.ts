/**
 * THE QUICK-PRICE CHIPS WRAP ON A LADDER, AND THE LADDER IS A POLICY.
 *
 * The Pint Drop composer offers five common prices, plus the pub's own last
 * logged price when it has one. At 390px the row a composer gives them is
 * 268px wide and a chip is about 60px, so five need 324px: they wrap. The 6
 * September 2026 design review recorded that the wrap was ACCIDENTAL - it fell
 * out of `flex-wrap` and the chips' own text widths, so the fifth chip landed
 * wherever the fourth left off and a slightly wider label (a `last` tag, or
 * `£10.50`) silently re-cut the rows.
 *
 * A deliberate ladder is a COLUMN COUNT: the chips sit in an equal-column grid,
 * so five chips read as four and one, the fifth starts the second row in the
 * first column, and six read as four and two. Nothing is squeezed, because a
 * column is never narrower than the tap target the row already promised, and
 * the count does not change with the viewport: the composer's row is 269px in
 * the phone sheet and 238px in the desktop drawer, so a wider rung would have
 * squeezed the desktop chips to 43px to fit five across.
 *
 * The numbers live here rather than in the stylesheet so one module answers
 * "how many across?" for the composer and any future surface.
 * components/map/spillComposer.css must match this table.
 */

/** Four across, at every width. */
export const PRICE_CHIP_COLUMNS = 4;

/** The narrowest a chip column may be: the shared control height. */
export const PRICE_CHIP_MIN_COLUMN_PX = 44;
