# Weekly email digest — "your London week in pints"

Cycle 8 PRD, item 2. A weekly reach channel that mirrors the push story: **one
provider seam, no-op until keys, honest content from real data only.** Nothing
is sent by the digest script. The shared Resend delivery provider is implemented.
Digest audience loading and send orchestration remain incomplete, even when
credentials exist. Credentials alone do not activate digest delivery.

## Architecture (three seams)

| Concern | File | Notes |
| --- | --- | --- |
| Delivery provider | `lib/emailProvider.ts` | `EmailProvider.send(messages)`; `noopEmailProvider` (active until keys) / `resendEmailProvider` (the Resend HTTP sender). `selectEmailProvider()` picks by env — same shape as `lib/pushProvider.ts` and `lib/storeBackend.ts`. `isResendConfigured` and the digest script's send gate both read `lib/emailProviderConfigured.mjs`. |
| Content generator + render | `lib/weeklyDigest.ts` | Pure + unit-tested. `generateWeeklyDigest(input)` → structured digest; `renderWeeklyDigestHtml` / `renderWeeklyDigestText`; `resolveDigestRecipients` (opt-in gate). Imports no store/env/fs. |
| Trigger | `scripts/send_weekly_digest.mjs` + `.github/workflows/weekly-digest.yml` | Batch orchestration + safety gates. The Monday cron stays commented out: keys alone do not turn it on, and sending to people is the captain's call. Manual dispatch exercises the safe no-op. |

The generator is deliberately decoupled from the app's large `Venue` type: the
script normalises real datasets into small `Digest*` input records (prices in
**GBP**, ISO `observedAt`), so composition stays pure and testable.

## Provider decision — Resend (default), Postmark (alternative)

**Recommended: Resend.** First-class transactional API, generous free tier, a
single `POST https://api.resend.com/emails` send, and DKIM/SPF via a verified
domain. Set:

- `RESEND_API_KEY` — server-only API key.
- `EMAIL_FROM` — a **verified** sender, e.g. `hello@pubmaxxing.com` (already on
  the owner queue).

`resendEmailProvider.send` is the transport, and `lib/emailProvider.ts` holds
its full contract. It sends one POST to `https://api.resend.com/emails` for each
message, one after another, with `Authorization: Bearer <key>`, a 10 second
deadline, and an `Idempotency-Key` header when the message carries
`idempotencyKey`. The body is `{ from, to, subject, html, text }` plus
`reply_to` and `headers` when the message carries them. A 2xx answer is
`sent` with the Resend id. A 400 or 422 `validation_error` on the `to` field,
or an address that fails `lib/emailAddress.ts`, is `invalid`. Every other
answer, a timeout and a network failure are `error`, because a refusal about
our key, our sender domain or our quota must never suppress a good address.
With no keys it answers every message `skipped`, exactly as the no-op does.
The logs carry a masked recipient and never the key. Pins:
`__tests__/emailProvider.test.ts`.

**Alternative: Postmark.** Same seam — only `isResendConfigured` /
`resendEmailProvider` swap for Postmark equivalents: `POST
https://api.postmarkapp.com/email`, header `X-Postmark-Server-Token`, body
`{ From, To, Subject, HtmlBody, TextBody }`. No caller changes.

## Opt-in stance — privacy-first (explicit opt-IN)

This older digest has no audience store. Its draft recipient contract uses
Supabase Auth (`auth.users`) and gates on **explicit opt-in**, not opt-out.
The [payday pint email](EMAIL_CAPTURE.md) has its own subscription store and
delivery controls. Those subscriptions do not opt anyone into this digest.

- A user is mailed **only** if they positively opted in **and** have not opted
  out. Opt-out **always wins** (`isDigestOptedIn` in `lib/weeklyDigest.ts`).
- For this digest, the draft flags live on the Supabase Auth user's
  metadata:
  - `user_metadata.digest_opt_in === true` → opted in
  - `user_metadata.digest_opt_out === true` → opted out
- Draft renderers carry `{{unsubscribe_url}}` and `{{postal_address}}` placeholders.
  `toEmailMessage(digest, { unsubscribeUrl, postalAddress })` requires both values.
  It escapes them for HTML and includes them in the plain-text alternative.
  It rejects a missing address, an invalid URL or any remaining placeholder.
  Supply the sender's real postal address, including the business name where needed.
  A nonempty address passes this check. The code cannot verify its accuracy.
- The URL check does not prove that unsubscribe works.
  Before this digest's delivery is enabled, implement and test its unsubscribe endpoint without an account or sign-in requirement.
  It must record suppression durably and exclude that recipient from later sends.
  Keep marketing delivery disabled until this path works and consent is recorded.

**Where the durable field goes (owner decision needed).** When opt-in volume
warrants it, add a `public.user_email_prefs` table keyed by `user_id →
auth.users(id)` with `digest_opt_in boolean`, `digest_opt_out boolean`,
`unsubscribe_token uuid`, `updated_at`. Swap the flag source in
`listOptInAudience` (in the send script) to read this table; `isDigestOptedIn`
and `resolveDigestRecipients` do not change. This mirrors the notifications
migration idiom (`supabase/migrations/…_0010_notifications.sql`).

## Honesty contract

Enforced by the generator and covered by tests:

- A section renders **only** when real data backs it — no "0 drops 🎉" filler, no
  invented prices or events.
- Prices honour an observed-at window (default 7 days); stale never reads live.
- Price sources and observation dates stay internal. What's-on lines retain their source links.
- An **empty week** yields a shorter email (greeting + one honest guardian tip +
  unsubscribe), never padding. See the three rendered examples in
  `docs/digest-samples/`.

## Data sources the send path normalises in

- **Prices:** `public/data/pint_index_snapshot.json` observations (PENCE → GBP)
  + the public slim-venue baseline (`lib/venuesSlim`).
- **Drops:** `lib/pintDrops.listAllVisiblePintDrops("london")` (count in window).
- **What's-on:** `public/data/whats_on/latest.json` (freshest, soon, in-scope).
- Drops / what's-on carry no borough → resolve `venueId` → borough via
  `venues_slim.json` to scope to a user's area.

## Fixtures

`docs/digest-samples/{full-week-camden,partial-week-london,empty-week-barnet}.{html,txt}`
are committed rendered examples for review — the **final provider-ready
messages** built via `toEmailMessage` with a fixed example unsubscribe URL and
an address labelled `EXAMPLE ONLY`, so no
`{{…}}` placeholder survives. Regenerate after an intentional copy/markup change:

```
WRITE_DIGEST_FIXTURES=1 npx vitest run __tests__/weeklyDigestFixtures.test.ts
```

The fixtures test also asserts the renderers stay in sync with the committed
files on every normal run.
