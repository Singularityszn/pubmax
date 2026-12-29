import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import postcss from "postcss";

const lineBaseline = {
  "app/auth/auth.css": 1315,
  "app/discover/discover.css": 999,
  "app/feed/feed.css": 1112,
  "app/globals.css": 5121,
  "app/messages/messages.css": 2327,
  "app/onboarding/onboarding.css": 901,
  "app/plan/plan.css": 2786,
  "app/rounds/[code]/round.css": 1027,
  "app/social/social.css": 2173,
  "app/u/[handle]/profile.css": 2400,
  "components/landing/landing.css": 860,
  "components/map/mapToolbar.css": 1068,
  "components/map/spillComposer.css": 1070,
  "components/map/venueSheet.css": 1881,
  "components/mobile/mobileMapShell.css": 806,
  "components/nav/siteNav.css": 1130,
  "components/pal/palChat.css": 807
};
const ruleBaseline = {
  "app/messages/messages.css": {
    "3063ff2a322a93883cbb422365425e400dc3a3e55f7b9842dfa9e75dffec4fc0": 1,
    "2416b8d79d0dd039ad681ded16bdf3399e0fc94e42bc33a898f6319047c75ee6": 1,
    "b3f88d318c433f867e24462f33ccfa8c8986881d9eaffa745fbf85fb082be4d1": 1
  },
  "app/plan/plan.css": {
    "f793a26a3084db9fe06eb5336d6cb2772c235be0213d81b4a397dcc6249c4a7e": 1,
    "0758aaa5b5f362480f924d6372e99085576eb9f91368195238cb045b6ca27b78": 1
  },
  "app/social/social.css": {
    "2dcf317ac8d16d120530a905fdcbf5383fbd56627c2d7b49b7407f393b6a4e13": 1,
    "95ddb5a3c04d98fcef82173da8e55dfe7c4af4d674151483914135c3afbb1280": 1,
    "d63ac0146d51ee75e81e8414b8d5da17df69a4b0d5780fd3ce6c0edb6755015b": 1,
    "f6f2766c251d87c6cf0f525f527c399aac9f924ed344aac626385278087a7e82": 1
  },
  "components/map/inspector/venueHero.css": {
    "e1f260e1db09c20378b3ff4770c66b4bcfe587563ddac7f5a92bed35fae538f9": 1,
    "9599d43d4e6dec83763fcc608a3c0f2794a7343539a61057aa22258a878b39da": 1
  },
  "components/map/lazyPanel.css": {
    "8d7a946a04a5d350d5074a7117561351cd2b535c51f7a1572ad55af4504032ee": 1
  },
  "components/map/twentyBuys/twentyBuysChip.css": {
    "76320ad838637fc8be35fe1762309c231ee0e7ceb4310d569cb6587a468a8eea": 1
  },
  "components/messages/messageNotificationSettings.css": {
    "4c84b7abccc2a4aa7e3dc27971039453d613b46b3fd2d9c91079ea26b8184809": 1
  },
  "components/messages/messageThreadActions.css": {
    "5f149f8029dfba6a711cf8208ef633f0f395da67ac2adf03cae616fa08566586": 1
  },
  "components/plan/planAccountGate.css": {
    "150141bff6582e29d3c3cd9d102b823fce5557c86f257705bdf18dbbdd05ce03": 1
  },
  "components/plan/planReceipt.css": {
    "a9fc53f4deb20e7664e6621b87a502d18a962db2c2a18937b110df30ccae9c7a": 1
  },
  "components/plan/slidingDoors.css": {
    "06bc6dbe39d41308d80867ec140461317b9102072097363bae0a60e8b801a5d2": 1
  },
  "components/social/crewSeeAgain.css": {
    "fccc4bc7437d9cf2998e60ee41e1914a947774c8c5b9d27fc7b2b6cb7054383d": 1
  }
};

// The compiled CSS dropped an unprefixed backdrop-filter that came before its -webkit- twin.
// These are the counts of blocks that predate the check. A count only goes down.
const prefixOrderBaseline = {
  "app/globals.css": 2,
  "app/historic/historic.css": 1,
  "app/materials.css": 1,
  "app/messages/messages.css": 1,
  "app/plan/plan.css": 2,
  "app/social/leaderboard/boardChart.css": 1,
  "components/auth/arrivalWelcome.css": 2,
  "components/auth/loginPage.css": 1,
  "components/command/commandPalette.css": 1,
  "components/map/cityStatusBanner.css": 3,
  "components/map/citySuggestBanner.css": 1,
  "components/map/mapVenueList.css": 1,
  "components/map/nationalPubInvite.css": 1,
  "components/map/pubmap/bandOnboardingChip.css": 2,
  "components/map/tonightLane.css": 4,
  "components/map/venueSheet.css": 2,
  "components/messages/messagePhotos.css": 1,
  "components/plan/planPubPicker.css": 1,
  "components/plan/planTuneSheet.css": 1,
  "components/profile/passportStamps.css": 1,
  "components/profile/profileImageCropper.css": 1,
  "components/recap/recapWashingLine.css": 1,
  "components/wild/pubSign.css": 1
};

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const name = join(dir, entry.name);
    if (entry.isDirectory()) return files(name);
    return entry.isFile() && name.endsWith(".css") ? [name] : [];
  });
}

const failures = [];
for (const file of [...files("app"), ...files("components")]) {
  const css = readFileSync(file, "utf8");
  const lines = css.split(/\r?\n/);
  const count = lines.length - (lines.at(-1) === "" ? 1 : 0);
  const limit = lineBaseline[file] ?? 800;
  if (count > limit) failures.push(`${file}: ${count} lines exceeds ${limit}; extract CSS to stay within 800 lines.`);
  const root = postcss.parse(css, { from: file });
  const misordered = [];
  root.walkRules((rule) => {
    const seen = new Set();
    rule.each((node) => {
      if (node.type !== "decl") return;
      if (node.prop.startsWith("-webkit-") && seen.has(node.prop.slice(8))) misordered.push(node.source.start.line);
      seen.add(node.prop);
    });
  });
  const allowed = prefixOrderBaseline[file] ?? 0;
  if (misordered.length > allowed) {
    failures.push(`${file}:${misordered.join(",")}: Write the -webkit- declaration before its unprefixed twin, or the build drops the unprefixed one.`);
  } else if (misordered.length < allowed) {
    failures.push(`${file}: ${misordered.length} blocks have the prefix order wrong; lower prefixOrderBaseline from ${allowed}.`);
  }
  if (file.startsWith("components/ui/")) continue;
  const remaining = { ...ruleBaseline[file] };
  root.walkRules((rule) => {
    if (!/\.(?:uiButton|uiChip|screenPrimary)(?:--[\w-]+)?(?![\w-])/.test(rule.selector)) return;
    const line = rule.source.start.line;
    const key = createHash("sha256").update(rule.toString()).digest("hex");
    if (remaining[key] > 0) { remaining[key]--; return; }
    const waiver = [lines[line - 1], lines[line - 2] ?? ""].join("\n");
    const match = waiver.match(/\/\* css-hygiene-ok: (\S[^\n]*?) \(expires (\d{4}-\d{2}-\d{2}), approved @karanmrn\) \*\//);
    const date = match && new Date(`${match[2]}T00:00:00Z`);
    const today = new Date().toISOString().slice(0, 10);
    if (match && !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === match[2] && match[2] >= today) return;
    failures.push(`${file}:${line}: Do not restyle UI primitives here. Use components/ui/ variants and docs/DESIGN_SYSTEM.md. Add a reasoned, unexpired css-hygiene-ok exception if approved.`);
  });
}
if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
} else console.log("CSS hygiene passed.");
