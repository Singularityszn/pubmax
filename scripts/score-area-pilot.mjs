#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";

const ORGANISERS = 5;
const PAIR_TARGET = 8;
const periods = ["ordinary-weekday", "busy-evening", "other"];
const checks = ["accepted", "servingAndPrice", "restrictions", "hours", "walk", "access"];
const option = z.strictObject({
  code: z.int().positive(),
  independent: z.boolean().nullable(),
  ...Object.fromEntries(checks.map(check => [check, z.boolean().nullable()])),
});
const request = z.strictObject({
  period: z.enum(periods),
  options: z.array(option).max(2),
  arranged: z.int().positive().or(z.literal(false)).nullable(),
}).refine(row => new Set(row.options.map(pub => pub.code)).size === row.options.length)
  .refine(row => !row.arranged || row.options.some(pub => pub.code === row.arranged && pub.accepted));
const organiser = z.strictObject({
  code: z.string().regex(/^[a-f0-9]{16}$/),
  consent: z.literal(true),
  requests: z.array(request).length(2),
});
const study = z.strictObject({
  area: z.int().min(1).max(99),
  organisers: z.array(organiser).min(1).max(ORGANISERS),
}).refine(row => new Set(row.organisers.map(person => person.code)).size === row.organisers.length);

const help = `npm run --silent report:area-pilot -- --template
npm run --silent report:area-pilot < area.json

Use one area number from 1 to 99 per report. Keep all names and addresses out.
Ask five independent organisers for two real requests each. Only include
consenting people who tried both. Set consent to true after asking.
Choose ordinary-weekday, busy-evening or other for the requested visit.
List the zero, one or two pubs suggested. Use the same positive number
for a pub throughout. Remove unused options. For each pub field below,
record true, false or null (unknown). Only a pub that passes all six
checks from accepted through access counts as a usable option.

accepted         The organiser would take the group there.
servingAndPrice  The requested drinks, sizes and prices match the budget.
restrictions     The offer applies at that time and to this group.
hours            The pub opens for the planned visit.
walk             The actual route and entrance work for this group.
access           The pub meets the group's access needs.
independent      The pub has an independent operator.
For arranged, enter the chosen pub number, false for no arrangement,
or null if unknown. Single arrangements count only when the group chose
the sole qualifying option.

Check every fact in person or against current evidence. Enter failed requests too.
Eight pairs in ten with both periods and an independent in the successful
pairs earn a repeat test with two unrelated groups. This is a research
threshold. It does not authorise a launch or paid promotion.`;

function template() {
  const blank = code => ({ code, independent: null, ...Object.fromEntries(checks.map(key => [key, null])) });
  return {
    area: null,
    organisers: Array.from({ length: ORGANISERS }, () => ({
      code: randomBytes(8).toString("hex"),
      consent: false,
      requests: Array.from({ length: 2 }, () => ({ period: null, options: [blank(1), blank(2)], arranged: null })),
    })),
  };
}

function score({ area, organisers }) {
  const requests = organisers.flatMap(person => person.requests);
  const byRequest = requests.map(row => ({
    ...row,
    valid: row.options.filter(pub => checks.every(key => pub[key] === true)),
  }));
  const pairs = byRequest.filter(row => row.valid.length === 2);
  const singles = byRequest.filter(row => row.valid.length === 1);
  const coverage = {
    weekday: pairs.some(row => row.period === "ordinary-weekday"),
    busyEvening: pairs.some(row => row.period === "busy-evening"),
    independent: pairs.some(row => row.valid.some(pub => pub.independent)),
  };
  const options = requests.flatMap(row => row.options);
  const gaps = Object.fromEntries(checks.map(key => [key, options.filter(pub => pub[key] !== true).length]));
  return {
    area,
    organisers: organisers.length,
    requests: requests.length,
    pairs: pairs.length,
    singleOptions: singles.length,
    singleArrangements: singles.filter(row => row.arranged === row.valid[0].code).length,
    noOptions: byRequest.length - pairs.length - singles.length,
    gaps,
    coverage,
    next: organisers.length < ORGANISERS ? "collect"
      : pairs.length < PAIR_TARGET ? "repair-gaps"
      : Object.values(coverage).every(Boolean) ? "repeat-with-new-groups" : "check-coverage",
  };
}

function readStudy() {
  let input;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    throw new Error("Supply one JSON area report on stdin.");
  }
  const result = study.safeParse(input);
  if (!result.success) throw new Error("Check area, consent, distinct codes and the two requests per organiser. See --help.");
  return result.data;
}

try {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && !["--template", "--help"].includes(args[0]))) throw new Error(help);
  if (args[0] === "--help" || (!args.length && process.stdin.isTTY)) console.log(help);
  else console.log(JSON.stringify(args[0] === "--template" ? template() : score(readStudy()), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
