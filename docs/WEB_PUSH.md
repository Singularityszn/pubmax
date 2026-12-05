# Push registration and delivery runbook

VAPID Web Push uses the existing `PushProvider` seam. The public registry in
`lib/pushTokenStore.ts` remains identity-free. Native tokens and web subscriptions
can share it, but the manual daily brief targets only web registrations.
Private messages and [follower alerts](#follower-alerts) share the account-bound registry described under
[Message alerts](#message-alerts). [Price alerts](#price-alerts) also keep their
own account-bound subscriptions. [Plan alerts](#plan-alerts) have account and device controls.

## Owner activation

1. Generate one long-lived VAPID pair: `npx web-push generate-vapid-keys`.
2. Set `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and optionally
   `VAPID_SUBJECT` in both production projects. Never commit the private key.
3. Apply additive migration
   `supabase/migrations/20260723121000_0052_web_push_subscriptions.sql`. It adds
   `web` to the existing identity-free registry and raises the opaque-token
   bound to 2048; existing native rows do not change.
4. Deploy only on the captain's instruction. The UI must call `registerWebPush()`
   only after a real user action. The installed-PWA prompt does so after a
   successful plan action in the current document. It participates in the shared
   prompt budget and never appears in an ordinary browser tab, the native shell,
   or on boot.

Without the VAPID pair the provider returns `vapid_not_configured` for every web
subscription and logs an actionable skip. Keyless app development remains
unchanged.

## Browser setup

The weekly nudge, London daily brief, and cheap-pint ping wait for the browser
to finish its first push subscription. After 60 seconds of subscription setup,
the disabled button shows **Still setting up notifications...**. The app keeps
waiting and does not show an error because subscription setup takes time.
When setup succeeds, the app registers the token and completes the requested
notification action. A subscription rejection, denied permission, or failed
token request can still produce an error.

The permission dialog also has no time limit. Service-worker readiness and the
existing-subscription read share a 10-second limit. The default public token
request has a separate 10-second limit. Leaving the control cancels the app's
wait and prevents a late subscription result from registering a token.
Cancellation does not stop the browser's own subscription work. Regression coverage is in
`__tests__/webPush.test.ts` and `__tests__/webPushPending.test.tsx`.

## Message alerts

The [Messages guide](../README.md#features) owns setup and preview controls.
Browser message alerts require VAPID. The iOS and Android apps use the existing
APNs and FCM providers. All platforms use migration
`supabase/migrations/20261116220000_0242_message_notifications.sql`.
Firstmate029 reports that migration 0242 from commit
`43d3a036208a51c0c0ae0526e8cb0690b4769003` is applied to production and verified.
Ordered presence updates additionally require
`supabase/migrations/20261117100000_0243_message_notification_presence_order.sql`.
Migration 0243 is not applied. Device binding writes additionally require
`supabase/migrations/20261125090000_0267_message_push_binding_order.sql`, which
requires 0243. Migration 0267 is not applied. Until it is applied, new device
bindings and releases fail with 503. Existing bindings keep delivering.
Application and deployment of each migration require the captain's separate
instructions. Each migration has its own rollback under
`supabase/migrations/rollback/`.

Every subscribe, restore and release carries the order in which this device
issued it. A binding write changes the stored binding only when it is newer than
the write that made that binding. A delayed release therefore cannot remove a
later restore, and a delayed restore cannot replace a later account's binding.
Client cancellation does not stop a database write that is already running, so
the database enforces this order. The database stores the order exactly as the
device issued it, so binds and releases stay comparable on a fast clock. The
order comes from the device clock and never falls. Each device keeps its highest
issued order in local storage, so a corrected clock continues from it.

`registerWebPush()` accepts a `saveToken` callback for private registration.
Message alerts use that callback to register through `/api/message-notifications`
without adding a public-broadcast registration. The browser subscription can
still be shared with existing public alerts. The
[permission matrix](security/PERMISSION_MATRIX.md) owns account, session,
subscription-secret and preview access rules.
Private registration and settings writes use a three-second request limit.
The native apps bind their tokens through the same authenticated route and
private registry. Tokens use `ios:<APNs token>` or `android:<FCM token>`.
Native devices keep the opt-in token and current binding in local storage across launches.
They refresh a device that opted in without asking for permission again.
A new native token replaces the previous binding.

Stored sends schedule `lib/messageNotifications.server.ts` alongside Realtime
signalling. Delivery failure does not fail the message send.
The sender must remain eligible, the message must remain visible, and the
recipient must have alerts enabled without a chat mute, sender mute or block.
Each recipient/message pair is claimed before delivery. A failed delivery is
not retried through that claim. A device viewing that conversation is excluded
while its presence is less than 30 seconds old. Visible clients renew every
20 seconds. A new client lifetime, visibility resume or rejected ordered write
requires an activity reservation through `presence-start`, scoped to the verified
account, session and exact subscription. Normal heartbeats reuse that reservation
and send one presence request. The store reports whether each ordered write
applied. A rejected write reserves again on the next heartbeat. A bearer refresh
within the same session keeps the reservation and uses the new bearer.
The server allocates this number beyond its stored ordering floor without
changing current presence. Heartbeats and clears carry `presenceVersion: 2`.
Older installed clients without this protocol receive 400 for presence writes.
They retain message delivery, consent and preview settings, but need a client
update for foreground suppression. Until migration 0243 is applied and an
activity reservation succeeds, foreground suppression is unavailable.
Message alerts still deliver. These failures do not drop private messages.

Each complete foreground attempt has a three-second limit, including credential
lookup, response bodies and notification tray reads. At most one native tray
read remains outstanding per mounted thread. Its expired result cannot close
notifications. A timeout permits recovery on the next heartbeat. Hiding or departing fences pending work. Account departure
pauses renewal until the exact original binding is confirmed restored. Settings
and visibility events cannot confirm restoration. Unmount and ownership loss
remain terminal.

The inbox and navigation badge share account-scoped reads and a private inbox
subscription. Each shared read has a three-second limit through response-body
completion. A timeout rejects its waiting readers and removes the pending entry,
so the next refresh can retry. Successful results remain shared for
250 milliseconds to cover readers rendering together. Arrival and read signals
invalidate the shared result. Visible tabs poll every 15 seconds when Realtime
is unavailable and every 60 seconds when it is live. Hidden tabs stop polling,
cancel pending badge reads and refresh when shown again. A completed message
read replaces a pending badge read. Aborted reads and replies from a previous
account cannot update the badge.

Native payloads contain the sender's name or handle and chat routing IDs, but
no message text or group title. Browser transport payloads contain generic text
and routing IDs. A preview-enabled worker asks an open client for its current
authorisation, then resolves the preview through the permission checks above.
Missing authorisation or a lookup that exceeds 1.5 seconds leaves the generic
alert. Browser notifications share a tag per conversation so later alerts
replace earlier ones without renotifying.

Sign-out and account switching attempt to detach the current message binding
and close its notifications. Failed detach requests remain queued for later
contact. Departure preserves the browser subscription used by public alerts.
Native departure stops waiting for tray cleanup after three seconds, so stalled
plugin work cannot block later binding writes or account restoration.
A signed-in account with alerts enabled can restore its device binding without
another permission prompt. Revoked sessions are excluded when delivery targets
are read. Alerts already in flight can still appear after departure.

## Follower alerts

The [feature guide](../README.md#features) owns Follow back and alert controls.
Follower delivery uses the message registry's existing consent and session binding.
It additionally requires migration
`supabase/migrations/20261202203000_0293_new_follower_push.sql`.
Application and deployment require the captain's separate instructions.
Its rollback removes the targeting function without changing preferences or bindings.
The [permission matrix](security/PERMISSION_MATRIX.md) owns access to that function.

`lib/followWrite.server.ts` schedules `lib/followPush.server.ts` only after a new
follow creates an Activity notification. A failed push does not fail the follow.
Both accounts must pass the public-availability check.
The follow must still exist, with no block or recipient mute of the follower.
Delivery excludes revoked sessions and selects at most 20 recipient bindings.
Valid browser subscriptions reach the web provider. Tagged iOS and Android tokens reach the native providers.

Delivery attempts are limited to one per actor-recipient pair per 24 hours and
ten per actor per hour. A failed limit check prevents delivery.
These limits apply before subscription lookup, so an attempt can consume its
allowance without a deliverable subscription. Invalid subscriptions are removed.
The browser payload uses generic text and routes to `/activity` without a private preview.
The native payload shows only the follower's name or handle and routes to their profile.

## Price alerts

The [feature guide](../README.md#features) owns setup, supported clients,
matching limits and browser subscription replacement. Price alerts require
the VAPID configuration above and migrations 0251, 0269, 0272 and 0273 under
`supabase/migrations/`. Their rollbacks are under `supabase/migrations/rollback/`.
Migration application and deployment require the captain's separate instructions.

`registerWebPush()` obtains the subscription without adding a public-broadcast
registration. `/api/price-alert` stores it through `lib/priceAlertStore.ts`.
The [permission matrix](security/PERMISSION_MATRIX.md) owns access rules.
The [privacy notice](../app/privacy/page.tsx) owns storage and retention disclosures.

A Pint Drop triggers delivery only when it completes a second-reporter
confirmation. A single unchecked Pint Drop does not qualify. The sender reads
the pair back before dispatch, and the pair must still be the pub's standing
confirmation. Private, hidden and non-pint reports do not qualify. The
[cron runbook](CRON_PLANE_RUNBOOK.md#what-runs-when) owns the listed-price scan
schedule. The scan considers sourced, explicitly pint-sized beer rows
from the authoritative UK price bundle. The canonical `priceStandingFor`
decision must still classify each row as listed at dispatch time. Expired
listings and estimates do not qualify.

A pair qualifies only when its confirmation time follows the preference's
`enabled_at`. The notification keeps the selected report's observation date,
so a subscription can begin between the two reports and still qualify.

Saving a new alert or changing its area records the current snapshot version
and leaves the preference pending. The scan records listing identities once
per snapshot before activating pending preferences against that baseline.
A listing qualifies only when its first discovery follows the preference's
activation cutoff, `enabled_at`.
The source observation date remains the date disclosed in the notification.
An already claimed listing does not prevent the scan from trying later candidates.

Delivery claims prevent repeat events and enforce the feature guide's daily
limit across both sources. Each claim records its queued time and delivery
state. An explicit temporary provider refusal remains retryable under the same
event claim. A successful delivery is not retried. An uncertain send remains
`unknown`, because repeating it could send a duplicate. Other explicit refusals
are terminal. An invalid subscription removes only the preference that still
holds that token. Cleanup failures are logged separately from delivery outcomes.

The reconciliation job awaits the scan within a budget measured from request
start. It saves snapshot, event, recipient and retry progress between runs.
Timestamp reads are batched, and empty matches advance without individual
recipient writes. Retries recheck current subscription eligibility. A community
retry also requires the same standing two-reporter confirmation. A listing retry
requires current snapshot membership and unexpired evidence.

The job reports `retryable`, `uncertain`, `failed` and `oldestPending` under
`alerts`. Pending work or delivery failures produce HTTP 503.
Uncertain or terminal outcomes alone do not permit automatic retries.
The initial community dispatch uses `fireAndForgetPush()`, so its failure does
not fail the Pint Drop write. Regression coverage is in `__tests__/priceAlert*.test.ts`
and `__tests__/priceAlertPref.test.tsx`.

## Night Signal broadcasts

`GET /api/night-signals` reads the feed without notification writes.
An operator starts delivery through the authenticated moderator route:

```sh
curl -sS -X POST -H "x-admin-token: $ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"action":"publish-snapshot"}' \
  https://pubmaxxing.com/api/admin/night-signals
```

The action uses active highlights from the deployed snapshot. It does not
publish candidate reviews or change the snapshot file. Empty highlights spend
no claim. Migration 0271 adds the service-only version claim and outcome store,
`night_signal_broadcasts`. Migration application requires the captain's separate instruction.

`lib/nightSignalPublishJob.server.ts` owns delivery outcomes. A known refusal
with no successful sends permits another operator attempt. Partial or uncertain
delivery remains `unknown` and cannot be reclaimed automatically. Delivered
versions cannot be reclaimed. Counts and outcomes remain attached to the version.
The forward migration preserves legacy claims. Its rollback preserves versions
that cannot safely retry in the legacy limiter before removing the outcome store.

## Plan alerts

Plan device bindings are off until a signed-in person enables them for the device.
A proposal decision targets only active account-linked members with an enabled
Plan device, an active sign-in session and no Plan alert opt-out. A first-stop edit, an accepted route
proposal that changes the first stop, or confirmation of a changed start pub
or time can alert the other members.
Crew invitations and join requests use the same opt-in for pushes to the
invitee's or host's browsers and phones. A phone alert shows only the person who acted. These host-edit and Crew pushes
use the message block and mute rule when both profiles are available. A host
edit push names the host when their profile is available, or else the Plan.
It leaves out the start pub and time, which show after the app opens. A Plan skips a push whose start pub ID and start time repeat
the last claimed delivery attempt, so two pubs with the same name still alert.
If no delivery is attempted, the claim is released. A Plan sends at most five in an hour. A Crew push names the
person who acted. It goes only to a recipient who passes the Social check
that Activity uses, so an account under 18 gets none. Each Crew sends at most one push to a person in five minutes.
A start-change push opens that Plan, another Plan push opens Plans, and a Crew
push opens the Crew. Public push registrations do not receive these alerts.
Host-edit, host RSVP and Crew pushes also reach a device bound for message
alerts, unless the person turned Plan alerts off. Turning Plan alerts off
stores the opt-out on the server, and turning them on clears it. Sign-out and
account switches do not. A device in both registries gets one push. Migration
0302 adds the opt-out. Without it, message-bound devices get none of these pushes,
while Plan alert bindings remain available, and turning Plan alerts off returns
an error instead of claiming success. The account switch and device registration
are separate controls. Removing a Plan device binding does not remove its message binding.
A device sends an ordered detach before sign-out or account switch.
The database keeps an ordering floor and advances the device generation on detach.
A session keeps the generation from its start, so a stale tab cannot restore its
owner even if it issues a later request. Failed detach blocks the account transition until retry.
A decision is claimed once before delivery.
A guest reply that becomes Going also alerts the host on their Plan alert
browsers and phones. A phone alert shows only the Plan name and opens the Plan.
The [permission matrix](security/PERMISSION_MATRIX.md) owns that rule.

Each alert needs the migrations below. Each migration has a rollback. Applying a
migration and deploying require separate captain instructions.

| Alert | Migrations |
| --- | --- |
| Proposal decision | 0278 claims the decision. 0282 stores the device binding and reads its targets. 0298 adds the read that skips a member who turned Plan alerts off. Before 0298 the alert uses the 0282 read. If a member turned Plan alerts off, it sends nothing. |
| Host edit and start change | 0282 stores the device binding. 0298 reads the permitted targets and stores the last host-edit push of each Plan. |
| Host RSVP | 0294 adds the reply status check. 0298 reads the host's targets. Without both, the reply saves and the host gets no alert. |
| Crew join request and invitation | 0298 reads the account's targets. |
| Any of these on a message-bound device | 0293 reads the message-bound devices. 0302 adds the Plan alert opt-out. |

Apply 0298 before 0302. The 0282 read does not know the opt-out, so with 0302
alone a member who joins and opts out while a decision is sent can still get it.


## Step Out weekly nudge

Separate from the city-wide daily brief. Step Out is **opt-in, default OFF**,
at most one place-bound push per week per subscription. Preference storage is
migration `0094` (`step_out_nudge_prefs`); delivery still uses the existing
web-push rails (`push_tokens` / VAPID). The You → Notifications control binds
the preference to a web subscription in a supported browser tab on a computer
or Android phone. An iPhone or iPad requires Home Screen install first. The
native app does not offer Step Out alerts yet. A browser with notifications
blocked directs the person to its site settings before another attempt.

Turning off the weekly nudge stops Step Out alerts. It preserves the shared
browser push subscription and its `push_tokens` registry entry, even when all
other notification preferences are off. Other notifications, including the
London daily brief and cheap-pint ping, can still use the shared subscription.

Operator / cron:

```sh
npm run push:step-out -- --dry-run
npm run push:step-out
```

Production schedule: `GET /api/cron/step-out-nudge` (Thursday 16:00 UTC) behind
`assertCronRequest`. Payload priority: Wanted near the night-area patch → open
Soft Plan → sourced deal ending tonight. Skip when nothing is owed — no filler.

Step Out and cheap-pint jobs read ordered `owner_actor` pages instead of one
unbounded subscriber query. Migration 0270 stores a separate leased cursor for
each job. The jobs checkpoint each visited subscriber and release the lease
when their time budget expires. An incomplete walk returns retryable HTTP 503.
The next eligible invocation resumes the saved cursor. Completion resets it.

## Manual daily brief

GitHub scheduled jobs remain blocked by the billing cap, so delivery is an
operator action:

```sh
npm run refresh:weather
npm run push:daily -- --dry-run
npm run push:daily
```

The script loads `.env.local`, reads the same `buildWeatherBrief`,
`rankTonightPicks`, and `toTonightPickDto` composition used by `/today`, and
sends no notification when weather is stale or there is no current sourced
Tonight pick. It also refuses to send without durable Supabase access because a
new process has no in-memory subscribers. Logs contain counts only, never push
endpoints or subscription keys.

The default send claims one durable budget per London calendar day before
delivery, preventing an accidental second operator run from spamming every
subscriber. Because the claim is consumed before network delivery, use
`npm run push:daily -- --force` only for a deliberate retry after checking the
first attempt's counts.

The service worker accepts only same-origin click-through paths. Malformed or
external URLs fall back to `/today`.

## Push-service destination allowlist

A browser-provided subscription endpoint becomes an outbound server request in
the VAPID provider, so it is treated as a stored-SSRF boundary. Registration,
storage, and delivery all require HTTPS on the default TLS port, an allowed
host, and a recognized path:

| Browser service | Allowed host | Accepted path |
| --- | --- | --- |
| Google FCM | `fcm.googleapis.com` | `/fcm/send/<token>` or `/wp/<token>` |
| Mozilla Autopush | `updates.push.services.mozilla.com` | `/wpush/<token>` |
| Apple Web Push | `web.push.apple.com` | `/<token>` |
| Microsoft WNS (Edge) | one label under `notify.windows.com` | `/w/?token=<token>` |

The Google endpoint forms are documented by the
[Chrome Web Push guide](https://developer.chrome.com/blog/push-notifications-on-the-open-web)
and [FCM reference](https://firebase.google.com/docs/reference/fcm/rest), the
Mozilla production host/path by the
[Autopush HTTP API](https://mozilla-services.github.io/autopush-rs/http.html),
and Apple documents using the endpoint returned by the subscription in
[Sending web push notifications](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers).

Edge subscribes through Windows Push Notification Services, whose regional
host varies (for example `wns2-par02p.notify.windows.com`). That row is the one
bounded pattern: exactly one DNS label before `notify.windows.com`, the fixed
`/w/` path and a non-empty `token` query (`lib/webPushSubscription.ts`).

Keep exact host matching for Google, Mozilla and Apple. Only WNS uses the
bounded host pattern above. Do not broaden it to arbitrary suffix or wildcard
matching. IP literals, localhost, arbitrary hosts, credentials, fragments,
non-HTTPS schemes, and custom ports stay rejected. Supporting a new push
service requires primary
browser/vendor evidence plus acceptance and rejection tests at the codec,
route/store, and provider-send boundaries.
