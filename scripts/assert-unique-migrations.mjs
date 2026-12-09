import { readdirSync } from "node:fs";

const legacy = {
  "0007": [
    "20260705214936_0007_function_search_path.sql",
    "20260706102502_0007_pub_presence.sql"
  ],
  "0013": [
    "20260707010745_0013_comment_replies.sql",
    "20260707053307_0013_comment_replies.sql"
  ],
  "0014": [
    "20260707010750_0014_realtime_publication.sql",
    "20260707053327_0014_realtime_publication.sql"
  ],
  "0015": [
    "20260707010941_0015_index_cleanup.sql",
    "20260707053355_0015_index_cleanup.sql"
  ],
  "0021": [
    "20260708230700_0021_pint_drop_last_train.sql",
    "20260709120000_0021_private_pint_drops_storage.sql"
  ],
  "0038": [
    "20260717065012_0038_plan_ending_selection.sql",
    "20260721000000_0038_night_contributor_withdrawn.sql"
  ],
  "0047": [
    "20260721130000_0047_cron_freshness_plane.sql",
    "20260721133000_0047_night_moment_alt_text.sql"
  ],
  "0059": [
    "20260728121000_0059_visit_report_review_lane.sql",
    "20260728140000_0059_contributor_leaderboard.sql"
  ],
  "0060": [
    "20260728130000_0060_community_venue_signals.sql",
    "20260728143000_0060_referrals.sql"
  ],
  "0070": [
    "20260806035204_0070_v1_release_security.sql",
    "20260806145644_0070_rate_limit_expiry.sql"
  ],
  "0123": [
    "20260828120000_0123_harvest_venue_overlays.sql",
    "20260829120000_0123_social_admin_moderation.sql"
  ],
  "0124": [
    "20260830120000_0124_social_admin_revision_guard.sql",
    "20260830170000_0124_plan_invite_canonical_membership.sql"
  ]
};
const timestamps = new Map();
const sequences = new Map();
for (const file of readdirSync("supabase/migrations").filter((name) => name.endsWith(".sql"))) {
  const match = file.match(/^(\d+)(?:_(\d{4}))?_/);
  if (!match) continue;
  const [, prefix, sequence] = match;
  const add = (map, key) => map.set(key, [...(map.get(key) ?? []), file]);
  add(timestamps, prefix);
  add(sequences, sequence ?? prefix);
}
const errors = [];
for (const [prefix, files] of timestamps) {
  if (files.length > 1) errors.push(`Duplicate migration prefix ${prefix}: ${files.join(", ")}`);
}
for (const [prefix, files] of sequences) {
  if (files.length > 1 && files.sort().join("\n") !== (legacy[prefix] ?? []).join("\n")) {
    errors.push(`Duplicate migration sequence ${prefix}: ${files.join(", ")}`);
  }
}
if (errors.length) { console.error(errors.join("\n")); process.exitCode = 1; }
else console.log("Migration prefixes and sequences are unique (apart from documented legacy pairs).");
