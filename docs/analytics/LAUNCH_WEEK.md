# Read the launch week

Start with one table during the first hundred users. Use the same complete week for every check.

1. Open the production PostHog project and paste [launch-week.sql](launch-week.sql) into the SQL editor.
2. Set the dashboard date filter to the last seven complete days. Exclude test accounts. The query uses the PostHog `{filters}` placeholder.
3. Check for seven daily rows before adding anything up. A missing day needs investigation. It gives no evidence of zero demand.
4. Inspect the first question below with an unexpected answer. Use the named dashboard only for that question.

| Question | Columns | Where to look next |
| --- | --- | --- |
| Do we see both sides of a visit? | `visitors_opening_a_pub` and `unmatched_sheet_readers` | **Measurement health**. If a pub sheet has no pageview on the same visitor-day, check consent, early exits and delivery before interpreting drop-off. |
| Did people find a pub? | `visitors_opening_a_pub` out of `visitors` | **Map and discovery**. Check speed on a phone and searches with no result. A reader can open many sheets. They count once each day. |
| Did a host make a Plan? | `plan_creations`, `plan_saves`, `crawl_locks` | **Plans and crawls**. Keep these event counts separate. A single Plan can trigger several. Verify a controlled host journey if any expected step is missing. |
| Did an invite reach a guest? | `invite_copies`, `guest_page_views`, `rsvps` | **Invites and the social loop**. Check the guest link on a second device. Copying a link proves no delivery. A vote or RSVP cannot confirm a crew joined. |

The first three columns after the date are daily estimates. The query groups by London day and daily identifier and includes only production, schema 3 and regular traffic. Visitors need a pageview. Adding days counts visitor-days. Privacy controls, blockers and delivery failures leave gaps. The other columns count actions, including repeat actions. The copy column counts the dedicated copy event only. See [historical clipboard events](METRICS.md#32-invitation-response-measures) for older clients.

Keep host actions and guest actions separate. One person's funnel cannot establish that somebody else joined. A chart that combines creation, clipboard copies, share handoffs and shortlists measures activity. Do not use it to count nights.

## Decide whether to expand

Ask the first five groups whether they went to the agreed pub. Use the existing consented host pilot for a longer study. Run `npm run --silent report:host-pilot -- --help` for the fields. Keep study files outside the repository. The pilot follows groups for 28 days. Never reconstruct repeat visits by joining PostHog identifiers across days.

## Before the first A/B test

The browser currently disables feature flags. Ordinary event counts cannot identify a test variant. Leave flag requests off until the owner confirms billing limits and approves the data collection change.

- Choose a single decision and a same-day result before enrolment. A host and a guest are separate actors.
- Verify assignment, actual display and outcome independently for both variants in a test environment. Count exposure only after display. Check reloads, opt-outs and missing assignments.
- Confirm that the project can afford both flag requests and analytics events within its existing allowance. Keep personal details, invite links and raw identifiers out of event properties.
- Report missing exposure and unexpected allocation before reading lift. With no baseline outcomes, test the journey manually first.
