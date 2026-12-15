#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";

const TARGETS = { sentUnaided: 12, secondAccountJoined: 8, met: 6, unpromptedRepeat: 4, guestHosted: 2 };
const GROUPS = 20;
const WINDOW_DAYS = 28;
const cohorts = ["independent", "founder", "reunion", "rehearsal"];
const channels = ["organiser", "club", "newsletter", "creator", "other"];
const day = z.int().min(0).max(366);
const eventDay = day.or(z.literal(false)).nullable();
const diary = z.strictObject({
  code: z.string().regex(/^[a-f0-9]{16}$/),
  consent: z.literal(true),
  cohort: z.enum(cohorts),
  area: z.int().min(1).max(99),
  channel: z.enum(channels),
  twiceMonthly: z.boolean(),
  daysSinceStart: day,
  sentUnaidedDay: eventDay,
  secondAccountJoinedDay: eventDay,
  metDay: day.nullable(),
  repeat: z.strictObject({
    day,
    prompted: z.boolean(),
    guestHosted: z.boolean(),
  }).nullable(),
  followUpComplete: z.boolean(),
  firstDropoutDay: eventDay,
}).refine(row => [row.metDay, row.sentUnaidedDay, row.secondAccountJoinedDay, row.firstDropoutDay]
  .every(value => typeof value !== "number" || value <= row.daysSinceStart))
  .refine(row => row.repeat === null || (row.metDay !== null && row.repeat.day > row.metDay
    && row.repeat.day <= row.daysSinceStart))
  .refine(row => !row.followUpComplete || row.daysSinceStart >= WINDOW_DAYS);

const help = `npm run --silent report:host-pilot -- --template
npm run --silent report:host-pilot < study.json

Use one random code per consenting group. Use an area number in place of a location.
Cohorts: ${cohorts.join(", ")}. Channels: ${channels.join(", ")}.
Day zero is the first proposal. Count one organiser per group.
Record an actual link sent without help. A copy tap cannot establish this.
Count a second account only on a confirmed join. An RSVP alone is insufficient.
For sentUnaidedDay, secondAccountJoinedDay and firstDropoutDay, record the day
of the first event. Use false for no event and null for unknown. Days 0 to 28 count.
Count the first reported meeting at the agreed pub in metDay. Leave unknowns null.
For a later outing using the product, use a repeat object such as
{"day": 18, "prompted": false, "guestHosted": true}. Count guest hosts separately.
Set followUpComplete only after the day 28 interview. Keep all enrolled groups.
Only independent groups that normally meet twice a month enter the decision.
The output contains counts. No data is stored or sent.`;

function template() {
  return Array.from({ length: GROUPS }, () => ({
    code: randomBytes(8).toString("hex"), consent: false, cohort: "independent", area: null, channel: null,
    twiceMonthly: null, daysSinceStart: 0, sentUnaidedDay: null, secondAccountJoinedDay: null, metDay: null,
    repeat: null, followUpComplete: false, firstDropoutDay: null,
  }));
}

const counted = value => typeof value === "number" && value <= WINDOW_DAYS;
const inWindow = row => counted(row.repeat?.day);
const repeated = row => inWindow(row) && !row.repeat.prompted;

function summary(rows) {
  const count = predicate => rows.filter(predicate).length;
  return {
    groups: rows.length,
    day28Pending: count(row => row.daysSinceStart < WINDOW_DAYS),
    followUpsMissing: count(row => row.daysSinceStart >= WINDOW_DAYS && !row.followUpComplete),
    sentUnaided: count(row => counted(row.sentUnaidedDay)),
    secondAccountJoined: count(row => counted(row.secondAccountJoinedDay)),
    sendsUnknown: count(row => row.sentUnaidedDay === null),
    joinsUnknown: count(row => row.secondAccountJoinedDay === null),
    met: count(row => counted(row.metDay)),
    unpromptedRepeat: count(repeated),
    repeatAreas: new Set(rows.filter(repeated).map(row => row.area)).size,
    guestHosted: count(row => inWindow(row) && row.repeat.guestHosted),
    groupsWithDropouts: count(row => counted(row.firstDropoutDay)),
  };
}

function score(rows) {
  const admitted = row => row.cohort === "independent" && row.twiceMonthly;
  const primary = rows.filter(admitted);
  if (primary.length > GROUPS) throw new Error("Use a single cohort of up to 20 independent groups per report.");
  const counts = summary(primary);
  const belowTarget = Object.keys(TARGETS).filter(key => counts[key] < TARGETS[key]);
  let decision = "collect";
  if (counts.groups === GROUPS && !counts.day28Pending) {
    if (counts.followUpsMissing) decision = "follow-up-incomplete";
    else decision = belowTarget.length ? "investigate" : "targets-met";
  }
  const other = rows.filter(row => !admitted(row)).map(row => row.cohort === "independent"
    ? { ...row, cohort: "lessFrequent" } : row);
  const breakdown = (list, key) => Object.fromEntries(
    Object.entries(Object.groupBy(list, row => row[key])).map(([name, group]) => [name, summary(group)]),
  );
  return { decision, targets: TARGETS, belowTarget, primary: counts,
    byChannel: breakdown(primary, "channel"), otherCohorts: breakdown(other, "cohort") };
}

function readDiaries() {
  let data;
  try { data = JSON.parse(readFileSync(0, "utf8")); }
  catch { throw new Error("Expected a JSON array on standard input. See --help."); }
  if (!Array.isArray(data) || !data.length) throw new Error("Provide at least one consented diary.");
  const seen = new Set();
  return data.map((value, i) => {
    const row = diary.safeParse(value);
    if (!row.success) {
      const field = row.error.issues[0]?.path[0] ?? "fields or timeline";
      throw new Error(`Check row ${i + 1} (${field}). See --help.`);
    }
    if (seen.has(row.data.code)) throw new Error(`Duplicate study code at row ${i + 1}.`);
    seen.add(row.data.code);
    return row.data;
  });
}

try {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && !["--template", "--help"].includes(args[0]))) throw new Error(help);
  if (args[0] === "--help" || (!args.length && process.stdin.isTTY)) console.log(help);
  else console.log(JSON.stringify(args[0] === "--template" ? template() : score(readDiaries()), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
