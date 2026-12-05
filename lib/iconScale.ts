// The one icon scale. Every lucide-react icon in app/ and components/ draws at
// one of these sizes and at Lucide's own stroke. A PURE LEAF importing
// nothing, so a component may import these values.
//
// Measured on 18 Oct 2026 before the scale landed: 478 icons drew at 23
// different sizes (10 to 44) and 7 stroke widths. Each icon moved to the
// nearest step below. A tie (15, 18, 22) went to the step its role names: an
// icon beside words took the smaller step and an icon alone in a control took
// the larger one.

/** The four sizes, in CSS pixels. */
export const ICON_SIZE = {
  /** Beside small text: meta lines, chips, captions, fine print (--text-2xs to --text-sm). */
  meta: 14,
  /** Beside body text and inside a labelled button, field or heading. */
  inline: 16,
  /** An icon alone in a control: close, overflow, header and tab bar icons. */
  control: 20,
  /** The few large controls, such as full-screen viewer chrome. */
  large: 24,
} as const;
