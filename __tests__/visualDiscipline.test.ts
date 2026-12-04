import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

// ─────────────────────────────────────────────────────────────────────────────
// VISUAL DISCIPLINE (docs/DESIGN_SYSTEM.md "Launch tokens" > "Coral is spent
// twice"; rule:
// docs/rules/components-design-system-and-launch-primitives.md).
//
// A coral FILL is the one primary action per screen (the floating create
//      disc, its second spend, retired on 1 Nov 2026). A selection (active
//      tab, pressed chip, chosen segment, the
//      page you are on) reads through --state-selected-*, a suggestion chip is
//      a neutral outline, and a kicker or eyebrow is muted ink.
// A focus ring is an affordance rather than a resting mark, so an `outline`
// may keep the accent everywhere.
// ─────────────────────────────────────────────────────────────────────────────

const ROOT = process.cwd();
const read = (file: string): string => readFileSync(join(ROOT, file), "utf8");

const CORAL = /var\(--(?:brass|color-accent|accent-action|tint-ink-accent)[\w-]*[,)]|#ff5a5f/i;

type Rule = { file: string; selector: string; body: string };

function rulesOf(file: string): Rule[] {
  const css = read(file).replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    out.push({ file, selector: m[1]!.trim().replace(/\s+/g, " "), body: m[2]! });
  }
  return out;
}

function stylesheets(): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".css")) files.push(relative(ROOT, path));
    }
  };
  walk(join(ROOT, "app"));
  walk(join(ROOT, "components"));
  return files;
}

/** Declarations that paint a resting mark: everything but the focus outline. */
function paint(body: string): string {
  return body.replace(/outline(?:-color)?\s*:[^;]+;?/g, "");
}

function rule(file: string, selector: string): Rule {
  const found = rulesOf(file).filter((r) => r.selector === selector);
  expect(found.length, `${selector} still has a rule in ${file}`).toBeGreaterThan(0);
  return { file, selector, body: found.map((r) => r.body).join(";") };
}

describe("coral is spent twice", () => {
  const globals = read("app/globals.css");

  it("declares the neutral selected row, mixed from ink and never from coral", () => {
    for (const token of ["--state-selected-surface", "--state-selected-border", "--state-selected-ink"]) {
      const value = new RegExp(`${token}\\s*:\\s*([^;]+);`).exec(globals)?.[1];
      expect(value, `${token} is declared in app/globals.css`).toBeDefined();
      expect(value, `${token} carries no coral`).not.toMatch(CORAL);
    }
  });

  // A suggestion is never a second primary: a neutral outline, at rest and on
  // hover, in both the /plan describe chips and the tonight vibe chips.
  const SUGGESTIONS: ReadonlyArray<readonly [file: string, prefix: string]> = [
    ["app/plan/plan.css", ".planDescribeFirst__chip"],
    ["components/vibe/vibeChips.css", ".vibeChip"],
    ["app/globals.css", ".vibeChip"],
  ];

  for (const [file, prefix] of SUGGESTIONS) {
    it(`${prefix} in ${file} is a neutral outline chip`, () => {
      const rules = rulesOf(file).filter((r) =>
        r.selector.split(",").some((part) => part.trim().replace(/^(?:button|a|\.palChat \w+)/, "").trim().startsWith(prefix)),
      );
      expect(rules.length, `${prefix} has rules in ${file}`).toBeGreaterThan(0);
      const coral = rules.filter((r) => CORAL.test(paint(r.body))).map((r) => r.selector);
      expect(coral, `${prefix} rules painting coral`).toEqual([]);
    });
  }

  it("a kicker is muted ink, and so is every eyebrow", () => {
    const kicker = rule("components/ui/kicker.css", ".kicker");
    expect(kicker.body).toMatch(/(?:^|[;\s])color:\s*var\(--color-text-muted\)/);
    expect(read("components/ui/kicker.tsx"), "the coral tone is gone, not switched off").not.toMatch(
      /tone|kickerMuted|accent/,
    );

    const offences = stylesheets()
      .flatMap(rulesOf)
      .filter((r) => /eyebrow|kicker/i.test(r.selector))
      .filter((r) => {
        const colour = /(?:^|[;\s])color\s*:\s*([^;]+)/.exec(r.body)?.[1] ?? "";
        return CORAL.test(colour);
      })
      .map((r) => `${r.file} ${r.selector}`);
    expect(offences, "a kicker or eyebrow takes var(--color-text-muted), never coral").toEqual([]);
  });
});
