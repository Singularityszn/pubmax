# Area news refresh

`data/area_news.json` holds dated London pub news with a real `sourceUrl` and an `observedAt` date for each fact. `lib/areaNews.ts` (`freshAreaNews`) serves a fact only for 21 days after its `observedAt`.

`lib/areaNews.server.ts` distinguishes an overdue source from a current source with no matching facts. When a non-empty pack has no observation within the serving window, an area request to `/api/area-news` returns `status: "stale"` and no entries. Borough pages and the mobile and desktop area-news panels show **Area updates are out of date.** Unreadable or invalid data keeps its separate unavailable state.

## Check current coverage

Read `latestObservedAt` and the entries in `data/area_news.json` for the current source dates. Use step 5 below to check coverage. The [freshness contract](./rules/lib-shared-seams-stores-http-freshness-brand.md) owns the source-date budget and advisory status. A successful freshness command does not establish that this advisory feed has fresh facts.

## Source permission

`lib/harvest/areaNewsSources.ts` lists the search service and each news publisher that the job may read, with the evidence and the date. `lib/harvest/sourcePolicy.ts` applies the list.

- **Keenable is refused.** Its terms forbid commercial use, so the job stops at its first search with `sourcePolicy refuses keenable-search` and leaves the file unchanged. Only a written permission from Keenable or a captain ruling changes that row.
- **A publisher needs its own row.** Read its `robots.txt` and its terms first, and record both. The job drops each search result, and each page that a search result led to, when its host has no allowed row.

## Who can do this

While the source table refuses Keenable, nobody can. After that, anyone who can reach `api.keenable.ai`. `KEENABLE_API_KEY` is optional: without it the job uses Keenable's public endpoint. The agent cloud containers cannot run it, because their network policy refuses that host.

## Steps

1. Start from fresh `main` on a new branch.
2. Run `npm run refresh:area-news`. It searches the previous and current month for London pub openings, closures, refurbishments, awards and price sightings. It drops each result that is not a page of a registered publisher. It reads each remaining page and keeps one dated fact per page published in the last 21 days. Legacy editorial rows stay in the archive. Earlier generated rows with `area-news-` IDs remain only while they pass current fact validation and stay within the serving window. `--max-results` defaults to 8 results per query. `--max-candidates` defaults to 36 distinct accepted URLs.

   Search stops when the producer collects `--max-candidates` distinct accepted URLs. Remaining queries cannot add candidates and are not sent.

   Any failed search, failed page fetch, or absence of valid facts stops the run and leaves the file unchanged. A successful run ends with `READY area news: N fresh facts from M candidates, 0 fetch failures, T total archive rows`.
3. Review every new entry in the diff against its `sourceUrl`:
   - The page says what `title` and `detail` say.
   - `observedAt` is the page's own date.
   - `area` is the right neighbourhood.
   - A self-reported price sighting is marked `confidence: "social"`. It is texture for the news layer, never a Pint Index input.

   If an entry fails review, correct the producer's validation and regenerate the file. Do not edit the generated dataset by hand.
4. If a new fact names a pub that should link to its venue, add it to `MATCH_TARGETS` in `scripts/build_area_news_matches.mjs` and run `node scripts/build_area_news_matches.mjs`. Skip this when no badge needs adding.
5. Check that the facts are servable. This count ignores the per-entry validation, so treat it as a rough check:

   ```
   node -e 'const a=require("./data/area_news.json");const c=new Date(Date.now()-21*864e5).toISOString().slice(0,10);console.log(a.entries.filter(e=>e.observedAt>=c).length)'
   ```

   Then run `npm run check:freshness`, `npm run validate-data` and `npx vitest run __tests__/areaNews.test.ts __tests__/areaNewsLoader.test.ts __tests__/refreshAreaNews.test.ts __tests__/checkFreshnessAreaNewsAdvisory.test.ts`.

Vercel cannot publish this committed file. The [cron runbook](./CRON_PLANE_RUNBOOK.md) describes the scheduled jobs that use durable stores instead.

## Next time

Each fact serves for 21 days from its own date, however new the file is. Refresh at least every two weeks, so a fresh fact lands before the newest one leaves the window.
