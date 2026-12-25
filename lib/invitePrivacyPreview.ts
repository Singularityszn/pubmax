// What an invite shows before the guest accepts. `PlanSummary.tsx` maps the redacted Plan preview into it.

export type InvitePrivacyPreviewDTO = {
  /** First crew member's display name; the plan host. */
  hostName: string;
  /** Broad London area name (e.g. "Shoreditch"), null when the plan has no Night Context. */
  areaName: string | null;
  /** Formatted start time in London time (e.g. "19:00"), or a fallback label. */
  startLabel: string;
  /** Number of stops on the route, without naming any of them. */
  stopCount: number;
  /** Top crew vibe label if the tally has one (e.g. "On a bender"), null when unavailable. */
  vibeLabel: string | null;
  /** Human-readable accessibility summary from the night context, null when not set. */
  accessibilitySummary: string | null;
};
