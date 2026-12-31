import type { Visibility } from "@/lib/spill";

// Honest, one-line copy per visibility lane (issue #24 / PRD "The Spill").
// Order matches VISIBILITIES so the segmented control and the allowlist never
// drift apart.
export const VISIBILITY_COPY: Record<Visibility, { label: string; helper: string }> = {
  public: { label: "Public", helper: "Everyone can see it." },
  friends: { label: "Friends", helper: "Only people who follow you back." },
  legacy: {
    label: "Pub notes",
    helper: "Not in the feed. Others see the entry on the pub's page, not your note or price.",
  },
  anonymous: { label: "Anonymous", helper: "Your handle is hidden." },
};

export const GENERATION_PRESETS = [
  { label: "Tonight", value: "Tonight" },
  { label: "Old memory", value: "Old memory" },
  { label: "Family story", value: "Family story" },
] as const;
