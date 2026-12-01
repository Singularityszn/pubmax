import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

// ─────────────────────────────────────────────────────────────────────────────
// A LINK TO A HEAVY ROUTE IS NOT PREFETCHED ON SIGHT
//
// Next prefetches every <Link> that enters the viewport. For a link to a
// STATIC destination that is a head start. For a link to one of this site's
// heavy dynamic routes it is a queue in front of the answer the reader is
// waiting for, and each deep link is keyed by its own query string, so nothing
// dedupes. components/nav/IntentLink.tsx states the shape in its own header: a
// Tonight arrival fired twenty `/plan?occasion=…` prefetches, each a real
// server render. #1598 measured the same thing on /pubs, where four prefetches
// pulled seven chunks and 159 KB of planning intent, coverage, contribution
// gate and price-badge code onto a page that draws none of them, and that -
// rather than the bundle - was what held the route over its own budget.
//
// /borough/westminster renders 206 such links on one 33,441px page.
//
// THE RULE. A <Link> whose href points at /map, /near, /plan, /pal or /social
// carries prefetch={false}. The alternative is IntentLink, which turns the
// automatic prefetch off and warms the ONE destination a pointer or a focus
// says is next; this fence never sees an IntentLink, because it reads the tag.
//
// This is a SOURCE fence rather than a browser measurement for the reason
// __tests__/coreUiAudit.test.ts is: the defect is invisible on screen, costs
// nothing to state in the source, and a new surface lands outside any list of
// inspected files.
//
// PENDING_GUARD is the documented backlog, in the shape
// __tests__/templatePatterns.test.ts already uses: every row names a file that
// still carries an unguarded heavy link. The list may only SHRINK - a row whose
// file is now clean fails too, so nobody leaves a door propped open by
// accident, and a file outside the list may never grow one.
// ─────────────────────────────────────────────────────────────────────────────

const ROOT = process.cwd();
const SCOPES = ["app", "components"] as const;

/**
 * The routes whose prefetch costs a real server render.
 *
 * Each is matched at a path-segment boundary, so `/plan` covers `/plan`,
 * `/plan?occasion=x` and `/plan/123` while `/planner` would be a different
 * route and is not this rule's business.
 */
const HEAVY_ROUTE_PREFIXES = ["/map", "/near", "/plan", "/pal", "/social"] as const;

/**
 * Helpers that BUILD one of those hrefs and whose name does not say so. A call
 * to one of these is a heavy link however the destination is spelled at the
 * call site, which is the whole point: `venueMapUrl(pub.id)` is `/map?sel=<id>`,
 * a distinct RSC payload per pub.
 *
 * The list is the SECOND check, not the first: a helper NAMED as a map link is
 * caught by `HEAVY_NAME` below, at the call site as well as on the value. An
 * allow-list alone goes stale the moment a new helper lands, which is exactly
 * how `spoonsValueMapHref` shipped 805 unguarded links (Astra's live walk,
 * 7 Sep 2026, finding B5b): absent from the list, and assigned to a const
 * called `href`, so neither check saw it.
 */
const HEAVY_HREF_HELPERS: ReadonlySet<string> = new Set([
  "boroughBrowseMapUrl",
  "boroughCoverageMapHref",
  "boroughMapUrl",
  "buildCrawlMapHref",
  "drinkSubtypePricedMapHref",
  "cityAwareMapPath",
  "cityMapShareUrl",
  "curatedCrawlMapHref",
  "exploreHref",
  "hungryCuisineHref",
  "mapHrefForCity",
  "nightAreaMapHref",
  "pintDropDoorHref",
  "placeStoryMapHref",
  "preferredCityMapHref",
  "venueAcceptUrl",
  "venueMapUrl",
]);

/**
 * A value or a helper NAMED as a map link is one. `row.mapHref`,
 * `item.venueMapUrl` and `pair.mapHref` are all `/map?sel=…` built one layer up,
 * and `spoonsValueMapHref(row)` is the same thing said as a call. Reading the
 * name is the only way to see either from here.
 *
 * The name is read with its underscores dropped, because an exported constant
 * is spelled in SCREAMING_CASE. `SPOONS_VALUE_MAP_HREF` is `/map?lens=spoons`,
 * the primary door off /spoons-value, and it is IMPORTED, so no `const` in the
 * calling file resolves it: read with its underscores, the fence could not see
 * the one call site finding B5 was about.
 */
const HEAVY_NAME = /(?:^|[a-z])(?:maphref|mapurl)$/;

function namesMapLink(name: string): boolean {
  return HEAVY_NAME.test(name.toLowerCase().replace(/_/g, ""));
}

/**
 * The backlog, and it may only SHRINK.
 *
 * The rule was cut over the surfaces the finding measured: the crawlable
 * landings, where the count multiplies with the dataset (/borough/{slug} is 206
 * of them on a 33,441px page) and where a stranger arrives from a search result
 * with nothing warm. Each file below still owes the guard. Several of them do
 * carry a per-row link - a feed card, a saved list, the /today pints card - but
 * over a short list inside the product rather than over a whole borough, so the
 * cost is single figures rather than a page-long queue. Taking them is a
 * mechanical follow-up; it is not this lane's measurement, and it is the reason
 * the list exists rather than the reason the rule waits.
 *
 * Removing a row is the whole of the work: add prefetch={false} at each site the
 * failure names, then delete the line. Adding one is not, and a file that is
 * clean again fails here until its row goes.
 */
const PENDING_GUARD: ReadonlyArray<{ file: string }> = [
  { file: "app/activity/ActivityClient.tsx" },
  { file: "app/admin/AdminClient.tsx" },
  { file: "app/feed/FeedPageClient.tsx" },
  { file: "app/p/[id]/page.tsx" },
  { file: "app/recap/[storyId]/page.tsx" },
  { file: "app/rounds/[code]/RoundPageClient.tsx" },
  { file: "app/social/crews/[crewId]/CrewDetailClient.tsx" },
  { file: "app/today/TodayGetThereStrip.tsx" },
  { file: "app/today/TodayPintsCard.tsx" },
  { file: "app/today/TodayQuietPintCard.tsx" },
  { file: "app/we-are-out/WeAreOutClient.tsx" },
  { file: "components/auth/LoginPage.tsx" },
  { file: "components/contributors/ContributorRecord.tsx" },
  { file: "components/feed/FeedCard.tsx" },
  { file: "components/feed/FeedSightings.tsx" },
  { file: "components/feed/PresenceStrip.tsx" },
  { file: "components/map/inspector/VenueStoryTab.tsx" },
  { file: "components/map/route/CrawlProgressSection.tsx" },
  { file: "components/map/TonightLane.tsx" },
  { file: "components/messages/MessageVenueCard.tsx" },
  { file: "components/moment/MomentCapture.tsx" },
  { file: "components/night/MorningReentryCard.tsx" },
  { file: "components/night/NightModeCard.tsx" },
  { file: "components/pal/PalExperience.tsx" },
  { file: "components/plan/CompletedPlanUsualLot.tsx" },
  { file: "components/plan/InviteMapLink.tsx" },
  { file: "components/plan/MapRouteTransferButton.tsx" },
  { file: "components/plan/PlanComposer.tsx" },
  { file: "components/plan/PlanIntake.tsx" },
  { file: "components/plan/PlanRoute.tsx" },
  { file: "components/plan/RecapDetail.tsx" },
  { file: "components/profile/FirstActionsRow.tsx" },
  { file: "components/profile/NightMemoryStudio.tsx" },
  { file: "components/profile/OutTonightBoard.tsx" },
  { file: "components/profile/PintPassport.tsx" },
  { file: "components/profile/SavedListDetail.tsx" },
  { file: "components/profile/SavedPubList.tsx" },
  { file: "components/pubpal/PubPalVoice.tsx" },
  { file: "components/social/ConfirmFollow.tsx" },
  { file: "components/social/PublicCrewRouteClient.tsx" },
];

function walk(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith(".tsx") && !/\.test\.tsx$/.test(entry)) out.push(full);
  }
}

function sourceFiles(): string[] {
  const out: string[] = [];
  for (const scope of SCOPES) walk(join(ROOT, scope), out);
  return out.sort();
}

/** The local name `next/link`'s default export was imported under, if at all. */
function nextLinkName(sf: ts.SourceFile): string | null {
  for (const statement of sf.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    if (!ts.isStringLiteral(statement.moduleSpecifier)) continue;
    if (statement.moduleSpecifier.text !== "next/link") continue;
    const name = statement.importClause?.name;
    if (name) return name.text;
  }
  return null;
}

function startsAtSegmentBoundary(value: string): boolean {
  return HEAVY_ROUTE_PREFIXES.some((prefix) => {
    if (!value.startsWith(prefix)) return false;
    const rest = value.slice(prefix.length);
    return rest === "" || rest.startsWith("/") || rest.startsWith("?") || rest.startsWith("#");
  });
}

/**
 * Whether an expression evaluates to a heavy href.
 *
 * `consts` carries the file's own `const x = …` bindings, because the two
 * discovery boards assign the href a line above the JSX and would otherwise
 * read as opaque.
 */
function isHeavyHref(node: ts.Node, consts: Map<string, ts.Expression>, seen: Set<string>): boolean {
  if (ts.isParenthesizedExpression(node)) return isHeavyHref(node.expression, consts, seen);
  if (ts.isJsxExpression(node)) return node.expression ? isHeavyHref(node.expression, consts, seen) : false;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return startsAtSegmentBoundary(node.text);
  }
  if (ts.isTemplateExpression(node)) {
    // `${venueMapUrl(id)}&log=1` has an EMPTY head, so the destination is the
    // first substitution rather than the literal text before it.
    if (node.head.text === "") {
      const first = node.templateSpans[0];
      return first ? isHeavyHref(first.expression, consts, seen) : false;
    }
    return startsAtSegmentBoundary(node.head.text);
  }
  if (ts.isCallExpression(node)) {
    const callee = ts.isPropertyAccessExpression(node.expression)
      ? node.expression.name.text
      : ts.isIdentifier(node.expression)
        ? node.expression.text
        : "";
    if (HEAVY_HREF_HELPERS.has(callee) || namesMapLink(callee)) return true;
    return node.arguments.some((arg) => isHeavyHref(arg, consts, seen));
  }
  if (ts.isConditionalExpression(node)) {
    return isHeavyHref(node.whenTrue, consts, seen) || isHeavyHref(node.whenFalse, consts, seen);
  }
  if (ts.isBinaryExpression(node)) {
    const kind = node.operatorToken.kind;
    if (kind === ts.SyntaxKind.BarBarToken || kind === ts.SyntaxKind.QuestionQuestionToken) {
      return isHeavyHref(node.left, consts, seen) || isHeavyHref(node.right, consts, seen);
    }
    return false;
  }
  if (ts.isPropertyAccessExpression(node)) return namesMapLink(node.name.text);
  if (ts.isIdentifier(node)) {
    if (namesMapLink(node.text)) return true;
    if (seen.has(node.text)) return false;
    const bound = consts.get(node.text);
    if (!bound) return false;
    seen.add(node.text);
    return isHeavyHref(bound, consts, seen);
  }
  return false;
}

/** Every `const name = <expression>` in the file, by name. */
function constBindings(sf: ts.SourceFile): Map<string, ts.Expression> {
  const consts = new Map<string, ts.Expression>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      consts.set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return consts;
}

/** A `prefetch={false}` attribute, the whole of the guard. */
function prefetchIsOff(element: ts.JsxOpeningLikeElement): boolean {
  for (const attribute of element.attributes.properties) {
    if (!ts.isJsxAttribute(attribute)) continue;
    if (attribute.name.getText() !== "prefetch") continue;
    const value = attribute.initializer;
    if (value && ts.isJsxExpression(value) && value.expression?.kind === ts.SyntaxKind.FalseKeyword) {
      return true;
    }
  }
  return false;
}

type Finding = { file: string; line: number; href: string };

function collectFindings(): Finding[] {
  const findings: Finding[] = [];
  for (const file of sourceFiles()) {
    const text = readFileSync(file, "utf8");
    if (!text.includes("next/link")) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const linkName = nextLinkName(sf);
    if (!linkName) continue;
    const consts = constBindings(sf);
    const visit = (node: ts.Node): void => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        if (node.tagName.getText(sf) === linkName && !prefetchIsOff(node)) {
          for (const attribute of node.attributes.properties) {
            if (!ts.isJsxAttribute(attribute)) continue;
            if (attribute.name.getText() !== "href") continue;
            const value = attribute.initializer;
            if (value && isHeavyHref(value, consts, new Set())) {
              findings.push({
                file: relative(ROOT, file),
                line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
                href: value.getText(sf).replace(/\s+/g, " ").slice(0, 80),
              });
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return findings;
}

describe("a heavy-route Link is never prefetched on sight", () => {
  const findings = collectFindings();
  const pending = new Set(PENDING_GUARD.map((row) => row.file));

  it("finds no unguarded heavy link outside the documented backlog", () => {
    const offences = findings
      .filter((finding) => !pending.has(finding.file))
      .map((finding) => `${finding.file}:${finding.line} href=${finding.href}`);
    expect(
      offences,
      "add prefetch={false}, or use components/nav/IntentLink.tsx to warm on intent",
    ).toEqual([]);
  });

  it("keeps the backlog honest: every pending file still carries one", () => {
    const live = new Set(findings.map((finding) => finding.file));
    const stale = PENDING_GUARD.filter((row) => !live.has(row.file)).map((row) => row.file);
    expect(stale, "delete these rows: the file is clean").toEqual([]);
  });

  it("reads the guarded surfaces as guarded", () => {
    const guarded = new Set(findings.map((finding) => finding.file));
    for (const file of [
      "components/landing/LandingHero.tsx",
      "components/pubs/PubsGallery.tsx",
      "app/borough/[slug]/page.tsx",
      // Astra's live walk, finding B5b: 805 row links and every /crawls door.
      "app/spoons-value/SpoonsValueTable.tsx",
      // ...and the page's own primary door, an imported SPOONS_VALUE_MAP_HREF.
      "app/spoons-value/page.tsx",
      "app/crawls/CrawlsPageClient.tsx",
      "app/crawls/[slug]/page.tsx",
      "app/crawls/[slug]/CrawlStoryPoster.tsx",
      "app/crawls/[slug]/not-found.tsx",
      // astra-review P1-3, batch one (10 Sep 2026): the two hubs, the map
      // canvas, the Pal chat, the profile, and five single-link surfaces.
      "app/discover/DiscoverPageClient.tsx",
      "app/social/SocialPageClient.tsx",
      "components/PubMap.tsx",
      "components/pal/PalChat.tsx",
      "app/u/[handle]/ProfilePageClient.tsx",
      "app/admin/AdminTokenForm.tsx",
      "app/plan/[id]/not-found.tsx",
      "app/plan/[id]/page.tsx",
      "app/rounds/page.tsx",
      "app/tonight/TonightListingsNotice.tsx",
      // #3552: the /map mount points whose prefetches dropped unused chunk
      // hints into the live document - the city menu's per-city /map links
      // and the Pal chip's /pal door.
      "components/map/CitySwitcher.tsx",
      "components/mobile/MobileMapShell.tsx",
      "components/pubpal/PubPalSummon.tsx",
    ]) {
      expect(guarded.has(file), `${file} carries an unguarded heavy link`).toBe(false);
    }
  });

  // The allow-list is what went stale. A helper whose own name says it builds a
  // map link is caught by the name, wherever it is called and whatever the call
  // site assigns it to.
  it("catches a map-link helper the allow-list has never heard of", () => {
    const sf = ts.createSourceFile(
      "sample.tsx",
      [
        'import Link from "next/link";',
        "export function Row({ row }: { row: { id: string } }) {",
        "  const href = someBrandNewMapHref(row);",
        "  return <Link href={href}>{row.id}</Link>;",
        "}",
      ].join("\n"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const consts = constBindings(sf);
    let checked = false;
    const visit = (node: ts.Node): void => {
      if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
        for (const attribute of node.attributes.properties) {
          if (!ts.isJsxAttribute(attribute)) continue;
          if (attribute.name.getText() !== "href") continue;
          const value = attribute.initializer;
          if (!value) continue;
          expect(isHeavyHref(value, consts, new Set())).toBe(true);
          checked = true;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    expect(checked).toBe(true);
  });

  // An exported href constant is spelled in SCREAMING_CASE and arrives by
  // import, so the file's own `const` table cannot resolve it. Its name is the
  // only thing this fence can read, underscores and all.
  it("catches an imported SCREAMING_CASE map-link constant", () => {
    const sf = ts.createSourceFile(
      "sample.tsx",
      [
        'import Link from "next/link";',
        'import { SPOONS_VALUE_MAP_HREF, SOME_ROUTE } from "@/lib/x";',
        "export function Door() {",
        "  return <><Link href={SPOONS_VALUE_MAP_HREF}>Map</Link><Link href={SOME_ROUTE}>Other</Link></>;",
        "}",
      ].join("\n"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const consts = constBindings(sf);
    const verdicts: boolean[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
        for (const attribute of node.attributes.properties) {
          if (!ts.isJsxAttribute(attribute)) continue;
          if (attribute.name.getText() !== "href") continue;
          const value = attribute.initializer;
          if (value) verdicts.push(isHeavyHref(value, consts, new Set()));
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    expect(verdicts).toEqual([true, false]);
  });
});
