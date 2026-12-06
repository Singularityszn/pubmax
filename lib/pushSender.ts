// Server-side push fan-out. Uses public-registry tokens or account-bound
// subscriptions (docs/WEB_PUSH.md), hands them to the selected provider
// (lib/pushProvider.ts), summarises the per-token results, and prunes any token
// the provider reports invalid (APNs 410 / BadDeviceToken).
//
import { after } from "next/server";

import { BRIEFING_PUSH_URL } from "@/lib/briefingArrival";
import { DAY_MS } from "@/lib/dayMs";
import { messageNotificationStore } from "@/lib/messageNotificationStore";
import { readNativeMessagePushToken } from "@/lib/messagePushToken";
import { isLimited } from "@/lib/pintDrops";
import { isMissingDatabaseFunction } from "@/lib/storeBackend";
import { decodeWebPushSubscription } from "@/lib/webPushSubscription";
import { planCrewUserIds } from "@/lib/planCrewIdentity";
import {
  PerTokenResult,
  PushPayload,
  selectPushProvider,
} from "@/lib/pushProvider";
import {
  pushTokenStore,
  type PushPlatform,
  type PushTokenInput,
} from "@/lib/pushTokenStore";
import {
  CHEAP_PINT_PING_THREAD_ID,
  type CheapPintPingPayload,
} from "@/lib/cheapPintPing";
import {
  STEP_OUT_NUDGE_THREAD_ID,
  type StepOutNudgePayload,
} from "@/lib/stepOutNudge";

/** A signal freshly promoted into the live snapshot — the broadcast payload. */
export type NightSignalHighlight = {
  id: string;
  /** Notification title, e.g. the venue / area name. */
  title: string;
  /** Notification body, e.g. the claim text. */
  body: string;
  /** Night-signal entity id, for deep-linking (rides APNs custom data). */
  entityId: string;
};

/** Reason a Plan changed. */
type PlanUpdateReason = "proposal_accepted" | "proposal_rejected" | "getin_changed" | "start_changed";

/** Plan-scoped notification input. */
export type PlanUpdatePayload = {
  planId: string;
  reason: PlanUpdateReason;
  title: string;
  body: string;
  useCallerCopy?: true;
};

/** Outcome of one fan-out, aggregated across tokens. */
export type PushDispatchSummary = {
  /** Tokens the send targeted (0 when no provider work was needed). */
  targeted: number;
  sent: number;
  skipped: number;
  /** Invalid tokens the provider reported — these were pruned from the store. */
  pruned: number;
  errors: number;
  results: PerTokenResult[];
};

const EMPTY_SUMMARY: PushDispatchSummary = {
  targeted: 0,
  sent: 0,
  skipped: 0,
  pruned: 0,
  errors: 0,
  results: [],
};

/**
 * Core send: deliver `payload` to `tokens`, prune any the provider marks
 * invalid, and summarise. Never throws for a per-token failure (the provider
 * returns those as results); a provider-level throw is caught and surfaced as
 * an all-error summary so callers (fire-and-forget) never see a rejection.
 */
export async function sendPushToTokens(
  targets: readonly PushTokenInput[],
  payload: PushPayload,
  invalidate?: (target: PushTokenInput) => Promise<unknown>,
): Promise<PushDispatchSummary> {
  if (targets.length === 0) return { ...EMPTY_SUMMARY };
  const platforms: readonly PushPlatform[] = ["ios", "android", "web"];
  const groups = new Map<PushPlatform, Array<{ target: PushTokenInput; index: number }>>();
  targets.forEach((target, index) => {
    const group = groups.get(target.platform) ?? [];
    group.push({ target, index });
    groups.set(target.platform, group);
  });
  const results = new Array<PerTokenResult>(targets.length);

  await Promise.all(platforms.map(async (platform) => {
    const group = groups.get(platform);
    if (!group) return;
    const provider = selectPushProvider(platform);
    let platformResults: PerTokenResult[];
    try {
      platformResults = await provider.send(group.map(({ target }) => target.token), payload);
    } catch (err) {
      console.error(
        `[pushSender] ${platform} provider send failed for ${group.length} token(s):`,
        err instanceof Error ? err.message : String(err),
      );
      platformResults = group.map(({ target }) => ({
        token: target.token,
        status: "error",
        reason: `${platform}_provider_threw`,
      }));
    }
    group.forEach(({ target, index }, groupIndex) => {
      results[index] = platformResults[groupIndex] ?? {
        token: target.token,
        status: "error",
        reason: `${platform}_provider_missing_result`,
      };
    });
  }));

  const invalid = results.filter((r) => r.status === "invalid");
  await Promise.allSettled(results.flatMap((result, index) => {
    if (result.status !== "invalid") return [];
    const target = targets[index]!;
    return [invalidate ? invalidate(target) : pushTokenStore().invalidate(target.token)];
  }));

  return {
    targeted: targets.length,
    sent: results.filter((r) => r.status === "sent").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    pruned: invalid.length,
    errors: results.filter((r) => r.status === "error").length,
    results,
  };
}

/**
 * Broadcast newly-live night signals to EVERY registered device. This is the
 * one launch event that can send today: a night signal going live is public,
 * so wholesale delivery to store.list() is correct (not a privacy leak).
 */
export async function broadcastNightSignalLive(
  highlights: readonly NightSignalHighlight[],
): Promise<PushDispatchSummary> {
  const lead = highlights[0];
  if (!lead) return { ...EMPTY_SUMMARY };
  const targets = await pushTokenStore().list();
  const extra = highlights.length - 1;
  const payload: PushPayload = {
    title: highlights.length === 1 ? "New tonight" : `${highlights.length} updates for tonight`,
    body: extra > 0 ? `${lead.body} + ${extra} more` : lead.body,
    threadId: "night-signals",
    data: {
      kind: "night_signal_live",
      url: "/tonight",
      entityId: lead.entityId,
      signalId: lead.id,
      count: String(highlights.length),
    },
  };
  return sendPushToTokens(targets, payload);
}

export type DailyBriefHighlight = {
  /** Source-backed weather verdict from lib/todayBrief.ts. */
  weatherLine: string;
  /** Highest-ranked, current What's-On pick from lib/todayBrief.ts. */
  topPickTitle: string;
  topPickPlace: string;
};

/** Manual installed-web daily brief. It is a city-wide public broadcast and
 * therefore does not pretend to have identity targeting before Wave 1.4. Only
 * explicit web subscriptions are selected; native APNs behaviour is unchanged. */
export async function broadcastDailyBrief(
  highlight: DailyBriefHighlight,
): Promise<PushDispatchSummary> {
  const registrations = await pushTokenStore().list();
  const targets = registrations.filter((registration) => registration.platform === "web");
  return sendPushToTokens(targets, {
    title: "Today in London",
    body: `${highlight.weatherLine} Tonight: ${highlight.topPickTitle} at ${highlight.topPickPlace}.`,
    threadId: "daily-brief",
    // BRIEFING_PUSH_URL, not "/today": the marker is how the brief's own
    // landing is told apart from any other arrival (lib/briefingArrival.ts).
    data: { kind: "daily_brief", url: BRIEFING_PUSH_URL },
  });
}

/** Deliver one place-bound Step Out nudge to a single web subscription. */
export async function sendStepOutNudge(
  subscriptionToken: string,
  payload: StepOutNudgePayload,
): Promise<PushDispatchSummary> {
  if (!subscriptionToken) return { ...EMPTY_SUMMARY };
  return sendPushToTokens([{ token: subscriptionToken, platform: "web" }], {
    title: payload.title,
    body: payload.body,
    threadId: STEP_OUT_NUDGE_THREAD_ID,
    data: {
      kind: "step_out_nudge",
      nudgeKind: payload.kind,
      url: payload.url,
      ...(payload.sourceLabel ? { sourceLabel: payload.sourceLabel } : {}),
    },
  });
}

export async function sendCheapPintPing(
  subscriptionToken: string,
  payload: CheapPintPingPayload,
): Promise<PushDispatchSummary> {
  if (!subscriptionToken) return { ...EMPTY_SUMMARY };
  return sendPushToTokens([{ token: subscriptionToken, platform: "web" }], {
    title: payload.title,
    body: payload.body,
    threadId: CHEAP_PINT_PING_THREAD_ID,
    data: {
      kind: "cheap_pint_ping",
      url: payload.url,
      venueId: payload.venueId,
      priceLabel: payload.priceLabel,
    },
  });
}

export async function sendPriceAlert(
  subscriptionToken: string,
  payload: { title: string; body: string; url: string },
): Promise<PushDispatchSummary> {
  return sendPushToTokens([{ token: subscriptionToken, platform: "web" }], {
    title: payload.title,
    body: payload.body,
    threadId: "price-alert",
    data: { kind: "price_alert", url: payload.url },
  });
}

// In-process dedup — a CHEAP FIRST CHECK ONLY, never the authority. It is
// per-instance state (empty on every cold start and on every fresh serverless
// instance), so on its own a single snapshot version would broadcast once PER
// INSTANCE = duplicate pushes to every device. The durable claim below is the
// authority; this Set only saves a redundant durable round trip on the hot path
// within one warm instance.
const broadcastedVersions = new Set<string>();

// The durable claim: a budget-of-1 rate-limit bucket keyed on the snapshot
// version — the same atomic mechanism every rate-limited route uses
// (lib/pintDrops.isLimited → Supabase RPC, with an in-memory fallback when
// Supabase is unconfigured). The first caller across ALL instances spends the
// single unit and broadcasts; every other caller is "limited" and skips, so a
// version broadcasts at most once globally. The window is long because a
// snapshot version (its generatedAt) is monotonic and never recurs — the claim
// only has to outlive the deploy generation, not forever.
const BROADCAST_CLAIM_WINDOW_MS = 7 * DAY_MS;

async function claimNightSignalBroadcast(version: string): Promise<boolean> {
  const key = `night-signal-broadcast:${version}`;
  // isLimited records the attempt atomically and returns false for the FIRST
  // unit (the winning claim), true once the budget of 1 is spent. Same key for
  // the local + durable arg, exactly like the push-tokens route. FAIL CLOSED:
  // when the durable limiter cannot answer, the default falls back to a
  // per-instance budget, and every warm instance would then win its own claim
  // and broadcast. A dropped broadcast is acceptable; a duplicate is not.
  return !(await isLimited(key, key, 1, BROADCAST_CLAIM_WINDOW_MS, { failClosed: true }));
}

/**
 * Legacy limiter-based broadcaster. The public feed no longer calls it.
 * Current operator delivery belongs to lib/nightSignalPublishJob.server.ts.
 * See docs/WEB_PUSH.md#night-signal-broadcasts for activation and outcome rules.
 *
 * AT-MOST-ONCE: the claim is consumed BEFORE the send. If the send then fails
 * (provider outage), the claim is deliberately NOT released — a dropped
 * broadcast is acceptable; a duplicate to every device is not.
 */
export async function maybeBroadcastNightSignalLive(
  version: string,
  highlights: readonly NightSignalHighlight[],
): Promise<PushDispatchSummary> {
  if (!version || broadcastedVersions.has(version)) return { ...EMPTY_SUMMARY };
  const won = await claimNightSignalBroadcast(version);
  // Mark the in-process Set regardless of outcome so a LOSING instance also
  // short-circuits its own future reads cheaply.
  broadcastedVersions.add(version);
  if (!won) return { ...EMPTY_SUMMARY };
  return broadcastNightSignalLive(highlights);
}

/** Test-only: forget which snapshot versions THIS INSTANCE has seen. Does not
 *  clear the durable claim (that is the whole point — it survives an instance
 *  reset), so a post-reset call for the same version still loses the claim. */
export function __resetNightSignalBroadcasts(): void {
  broadcastedVersions.clear();
}

/** Browsers get the full alert copy. Phones show `native` on the lock screen,
 * so it names only the sender or the Plan. */
export type AccountPushPayloads = { web: PushPayload; native: PushPayload };

function combineSummaries(...summaries: PushDispatchSummary[]): PushDispatchSummary {
  return {
    targeted: summaries.reduce((total, summary) => total + summary.targeted, 0),
    sent: summaries.reduce((total, summary) => total + summary.sent, 0),
    skipped: summaries.reduce((total, summary) => total + summary.skipped, 0),
    pruned: summaries.reduce((total, summary) => total + summary.pruned, 0),
    errors: summaries.reduce((total, summary) => total + summary.errors, 0),
    results: summaries.flatMap((summary) => summary.results),
  };
}

// The message registry stores APNs hex tokens in lower case and the Plan
// registry keeps Capacitor's upper case, so one iPhone must fold to one key.
function socialPushDeviceKey({ platform, token }: PushTokenInput): string {
  if (platform === "web") return `web:${decodeWebPushSubscription(token)?.endpoint ?? token}`;
  return `${platform}:${platform === "ios" ? token.toLowerCase() : token}`;
}

function messageBoundTarget(token: string): PushTokenInput | null {
  return readNativeMessagePushToken(token) ?? (decodeWebPushSubscription(token) ? { platform: "web", token } : null);
}

/**
 * Devices for Plan, host RSVP, Crew and start-change alerts: Plan alert
 * bindings plus message-bound devices of people who have not turned Plan
 * alerts off. One device that sits in both registries gets one alert.
 */
type SocialPushTarget = PushTokenInput & { planTokens: string[]; messageTokens: Array<{ userId: string; token: string }> };

async function resolveSocialPushTargets(
  userIds: readonly string[],
  planAlertTargets: (userIds: string[]) => Promise<PushTokenInput[]> = (ids) => pushTokenStore().accountTargets(ids),
  eligibleMessageUsers?: (userIds: string[]) => Promise<string[]>,
): Promise<SocialPushTarget[]> {
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return [];
  const store = messageNotificationStore();
  const optedOut = await store.planAlertOptOuts(unique).catch(() => undefined);
  if (optedOut === undefined) return [];
  const allowed = unique.filter(userId => !optedOut?.has(userId));
  if (allowed.length === 0) return [];
  const [planBound, messageUsers] = await Promise.all([
    planAlertTargets(allowed),
    !optedOut ? [] : eligibleMessageUsers ? eligibleMessageUsers(allowed) : allowed,
  ]);
  const messageBound = await Promise.all(messageUsers.map(async userId => ({ userId, tokens: await store.followerTargets(userId).catch(() => []) })));
  const devices = new Map<string, SocialPushTarget>();
  for (const target of planBound) {
    const key = socialPushDeviceKey(target);
    const device = devices.get(key) ?? { ...target, planTokens: [], messageTokens: [] };
    device.planTokens.push(target.token);
    devices.set(key, device);
  }
  for (const { userId, tokens } of messageBound) for (const token of tokens) {
    const target = messageBoundTarget(token);
    if (!target) continue;
    const key = socialPushDeviceKey(target);
    const device = devices.get(key) ?? { ...target, planTokens: [], messageTokens: [] };
    device.messageTokens.push({ userId, token });
    devices.set(key, device);
  }
  return [...devices.values()];
}

async function invalidateSocialTarget(target: PushTokenInput): Promise<void> {
  const social = target as SocialPushTarget;
  await Promise.all([
    ...social.planTokens.map(token => pushTokenStore().invalidate(token)),
    ...social.messageTokens.map(({ userId, token }) => messageNotificationStore().removeToken(userId, token)),
  ]);
}

export async function notifyAccount(
  userId: string,
  payloads: AccountPushPayloads,
  beforeDelivery?: () => Promise<boolean>,
): Promise<PushDispatchSummary> {
  const targets = await resolveSocialPushTargets([userId]);
  if (targets.length === 0 || (beforeDelivery && !await beforeDelivery())) return { ...EMPTY_SUMMARY };
  return combineSummaries(...await Promise.all([
    sendPushToTokens(targets.filter(({ platform }) => platform === "web"), payloads.web, invalidateSocialTarget),
    sendPushToTokens(targets.filter(({ platform }) => platform !== "web"), payloads.native, invalidateSocialTarget),
  ]));
}

async function resolvePlanTokens(
  planId: string,
  recipients?: (userIds: string[]) => Promise<string[]>,
): Promise<PushTokenInput[]> {
  const members = await planCrewUserIds(planId);
  if (!members.ok) return [];
  const userIds = members.value.map(member => member.userId);
  const planAlertTargets = async (ids: string[]) => {
    try { return await pushTokenStore().planTargets(planId, ids); }
    catch (error) {
      // Before migration 0298 a decision push that nobody opted out of keeps
      // the migration 0282 read, so its spent claim still delivers.
      if (recipients || ids.length !== new Set(userIds).size || !isMissingDatabaseFunction(error)) throw error;
      return pushTokenStore().planTargets(planId);
    }
  };
  // Without a recipient filter (proposal decisions) only Plan alert devices are
  // reached, but the account opt-out still applies.
  return resolveSocialPushTargets(recipients ? await recipients(userIds) : userIds, planAlertTargets, async ids => {
    if (!recipients) return [];
    const current = await planCrewUserIds(planId);
    if (!current.ok) return [];
    const active = new Set(current.value.map(member => member.userId));
    return ids.filter(id => active.has(id));
  });
}

export async function notifyHostRsvpPush(
  hostUserId: string,
  subject: string,
  url: string,
  planName: string,
): Promise<PushDispatchSummary> {
  const bucket = `host-rsvp:${subject}:${hostUserId}`;
  const threadId = `host-rsvp:${subject}`;
  const data = { kind: "host_rsvp", url };
  return notifyAccount(hostUserId, {
    web: { title: "New RSVP", body: "Open your crawl to see the reply.", threadId, data },
    native: { title: planName, body: "New RSVP", threadId, data },
  }, async () => !await isLimited(bucket, bucket, 1, 3 * 60_000, { failClosed: true }));
}

export async function notifyPlanUpdate(
  payload: PlanUpdatePayload,
  recipients?: (userIds: string[]) => Promise<string[]>,
  beforeDelivery?: () => Promise<boolean>,
): Promise<PushDispatchSummary> {
  const targets = await resolvePlanTokens(payload.planId, recipients);
  if (targets.length === 0) return { ...EMPTY_SUMMARY };
  if (beforeDelivery && !await beforeDelivery()) return { ...EMPTY_SUMMARY };
  return sendPushToTokens(targets, {
    title: payload.useCallerCopy ? payload.title : "Plan update",
    body: payload.useCallerCopy ? payload.body : "Open your Plans to see what changed.",
    threadId: "plans",
    data: { kind: "plan_update", url: payload.reason === "start_changed" ? `/plan/${encodeURIComponent(payload.planId)}` : "/plan" },
  }, recipients ? invalidateSocialTarget : undefined);
}

/**
 * Fire a push send without blocking the caller. Swallows every failure — a push
 * is best-effort (a dropped notification just means no notification). Use at
 * request handlers so the HTTP response never waits on delivery. The send is
 * handed to `after()` so Vercel keeps the function alive until it settles;
 * without it the platform can freeze the instance once the response is sent
 * and the push never leaves (the `lib/pintDropsBroadcast.server.ts` idiom).
 */
export function fireAndForgetPush(run: () => Promise<unknown>): void {
  const started = Promise.resolve()
    .then(run)
    .catch((err) => {
      console.error(
        "[pushSender] fire-and-forget push failed:",
        err instanceof Error ? err.message : String(err),
      );
    });
  try {
    after(started);
  } catch {
    /* No request scope to hang it on; the promise above still runs. */
  }
}
