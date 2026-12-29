import "server-only";

import { createHash } from "crypto";

// "Ask the pub for a table": who gets the request, and whether PUBMAXX sent it.
//
// Delivery lifecycle and retries:
// docs/rules/lib-shared-seams-stores-http-freshness-brand.md
// #a-table-request-is-a-message-to-a-pub-and-only-a-send-counts-as-sent.
//
// NO ADDRESS LEAVES. The operator's address is read here and handed to the
// email seam alone; the answer names an outcome and nothing else. The person's
// contact rides as the email's Reply-To (when they chose email) so the pub
// replies to them directly, and it is never logged.

import { normalizeEmail } from "@/lib/emailAddress";
import { noopEmailProvider, selectEmailProvider, type EmailProvider } from "@/lib/emailProvider";
import { log } from "@/lib/log";
import { operatorAccountAddress } from "@/lib/operatorAccountAddress.server";
import { TABLE_REQUESTS_LIVE, tableRequestOperatorEmail, type TableRequest, type TableRequestFields } from "@/lib/tableRequests";
import { tableFloor, tableRequestsStore, type TableRequestsStore } from "@/lib/tableRequestsStore";

type TableRequestNotSentReason =
  | "no_operator"
  | "no_operator_address"
  | "email_not_sent";

export type TableRequestDeliveryOutcome =
  | { outcome: "sent" }
  | { outcome: "retryable" }
  | { outcome: "changed" }
  | { outcome: "uncertain" }
  | { outcome: "not_sent"; reason: TableRequestNotSentReason };

export type TableRequestDeliveryDeps = {
  operatorAddress: (accountId: string) => Promise<string | null>;
  emailProvider: () => EmailProvider;
  store: () => TableRequestsStore;
};

/** At most this many operators are emailed for one request. */
const MAX_OPERATOR_RECIPIENTS = 3;
const MAX_PENDING_RETRY_AGE_MS = 23 * 60 * 60 * 1000;

const DEFAULT_DEPS: TableRequestDeliveryDeps = {
  operatorAddress: operatorAccountAddress,
  emailProvider: selectEmailProvider,
  store: tableRequestsStore,
};

type Audience = { accounts: string[]; stamp: string };

async function currentAudience(venueId: string, key?: string): Promise<Audience | null> {
  if (!TABLE_REQUESTS_LIVE) return null;
  const audience = await tableFloor.audience(venueId, key ?? null, MAX_OPERATOR_RECIPIENTS);
  if (!audience?.claims.length) return null;
  // Bind this retry to its original pub and verified claims. No address goes into the receipt.
  const stamp = createHash("sha256").update(JSON.stringify([key, venueId, audience.revision, audience.claims])).digest("hex");
  return { accounts: audience.claims.map(([account]) => account), stamp };
}

async function operatorAddresses(accounts: string[], deps: TableRequestDeliveryDeps): Promise<string[]> {
  const addresses = await Promise.all(accounts.map(id => deps.operatorAddress(id)));
  return [...new Set(addresses.map(normalizeEmail).filter(Boolean))];
}

async function discardQuietly(store: TableRequestsStore, id: string): Promise<void> {
  try {
    await store.discard(id);
  } catch (err) {
    log("error", "table_request.discard_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function terminalOutcome(request: TableRequest | null): TableRequestDeliveryOutcome | null {
  if (request?.delivery === "emailed") return { outcome: "sent" };
  if (request?.delivery === "not_sent") return { outcome: "not_sent", reason: "email_not_sent" };
  return null;
}

async function reconcileNotSent(
  store: TableRequestsStore,
  request: TableRequest | undefined,
  reason?: TableRequestNotSentReason,
): Promise<TableRequestDeliveryOutcome> {
  if (!request) return reason ? { outcome: "not_sent", reason } : { outcome: "retryable" };
  try {
    if (reason && request.delivery === "resolving") {
      const claimed = await store.transition(request, "confirm_not_sent");
      if (claimed) return { outcome: "not_sent", reason };
    }
    const stored = await store.findForRequester(request.id, request.requesterUserId);
    return terminalOutcome(stored) ?? { outcome: "retryable" };
  } catch {
    return { outcome: "retryable" };
  }
}

/** One stable UUID per account and retry key. */
function tableRequestIdForKey(requesterUserId: string, requestKey: string): string {
  const hex = createHash("sha256").update(`table-request:${requesterUserId}:${requestKey}`).digest("hex");
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function replay(row: TableRequest, fields: TableRequestFields): TableRequestDeliveryOutcome | null {
  if (row.venueId !== fields.venueId || row.requesterUserId !== fields.requesterUserId || row.name !== fields.name
    || row.date !== fields.date || row.time !== fields.time || row.partySize !== fields.partySize || row.note !== fields.note
    || row.contactKind !== fields.contactKind || row.contactValue !== fields.contactValue) return { outcome: "changed" };
  return terminalOutcome(row);
}

type Attempt = { audience: Audience; row?: TableRequest };

async function startAttempt(
  fields: TableRequestFields, key: string | undefined, store: TableRequestsStore, now: number,
): Promise<Attempt | TableRequestDeliveryOutcome> {
  const existing = key ? await store.findForRequester(key, fields.requesterUserId) : null;
  const result = existing && replay(existing, fields);
  if (result) return result;

  const audience = await currentAudience(fields.venueId, key);
  if (key) {
    const decision = await tableFloor.bind(fields.venueId, key, audience?.stamp ?? null);
    if (decision === "changed") return { outcome: "uncertain" };
    if (decision === "closed") return { outcome: "not_sent", reason: "no_operator" };
  }
  if (!audience) return { outcome: "not_sent", reason: "no_operator" };
  if (!key) return { audience };
  const row = existing ?? await store.create(fields, now, key, "resolving");
  // Another phone can win the insert after the first lookup.
  return replay(row, fields) ?? { audience, row };
}

// The operator who opted in can still be verified while a second recipient has lost access.
async function checkAudience(
  venueId: string, audience: Audience, store: TableRequestsStore, requestId: string, keyedId?: string,
): Promise<TableRequestDeliveryOutcome | null> {
  const current = await currentAudience(venueId, keyedId).catch(() => undefined);
  if (current?.stamp === audience.stamp) return null;
  if (keyedId) return { outcome: current === undefined ? "retryable" : "uncertain" };
  await discardQuietly(store, requestId);
  return current === undefined ? { outcome: "retryable" } : { outcome: "not_sent", reason: "no_operator" };
}

async function confirmRecipients(
  venue: string, audience: Audience, addresses: string[], deps: TableRequestDeliveryDeps, store: TableRequestsStore,
  requestId: string, keyedId?: string,
): Promise<TableRequestDeliveryOutcome | null> {
  try {
    const fresh = (await operatorAddresses(audience.accounts, deps)).sort();
    if (fresh.length !== addresses.length || fresh.some((value, index) => value !== addresses[index])) {
      if (keyedId) return { outcome: "uncertain" };
      await discardQuietly(store, requestId);
      return { outcome: "not_sent", reason: "no_operator_address" };
    }
  } catch {
    if (!keyedId) await discardQuietly(store, requestId);
    return { outcome: "retryable" };
  }
  return checkAudience(venue, audience, store, requestId, keyedId);
}

export async function deliverTableRequest(
  fields: TableRequestFields,
  venueName: string,
  requestKey: string | null,
  deps: TableRequestDeliveryDeps = DEFAULT_DEPS,
  now: number = Date.now(),
): Promise<TableRequestDeliveryOutcome> {
  const keyedId = requestKey ? tableRequestIdForKey(fields.requesterUserId, requestKey) : undefined;
  let store: TableRequestsStore;
  let stored: TableRequest | undefined;
  let audience: Audience;
  const startedAt = Date.now();
  try {
    store = deps.store();
    const attempt = await startAttempt(fields, keyedId, store, now);
    if ("outcome" in attempt) return attempt;
    stored = attempt.row;
    audience = attempt.audience;
  } catch (err) {
    log("error", "table_request.store_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    return { outcome: "retryable" };
  }

  const emailProvider = deps.emailProvider();
  if (emailProvider === noopEmailProvider) {
    return reconcileNotSent(store, stored, "email_not_sent");
  }

  let addresses: string[];
  try {
    addresses = await operatorAddresses(audience.accounts, deps);
  } catch {
    return reconcileNotSent(store, stored);
  }
  if (!addresses.length) return reconcileNotSent(store, stored, "no_operator_address");

  let requestId: string;
  try {
    stored ??= await store.create(fields, now);
    requestId = stored.id;
    const age = now + Math.max(0, Date.now() - startedAt) - Date.parse(stored.createdAt);
    if (!Number.isFinite(age) || age < 0 || age >= MAX_PENDING_RETRY_AGE_MS) {
      return { outcome: "uncertain" };
    }
    if (stored.delivery === "resolving") {
      stored = await store.transition(stored, "begin_send", now)
        ?? await store.findForRequester(requestId, fields.requesterUserId) ?? undefined;
    }
    const terminal = terminalOutcome(stored ?? null);
    if (terminal) return terminal;
    if (stored?.delivery !== "pending") return { outcome: "retryable" };
  } catch (err) {
    log("error", "table_request.store_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    return { outcome: "retryable" };
  }

  // A claim can keep its ID while its recipient changes. Freeze the set of
  // provider keys separately once address resolution succeeds.
  const recipients = addresses.sort().map(to => ({
    to, idempotencyKey: `table-request:${requestId}:${createHash("sha256").update(to).digest("hex")}`,
  }));
  if (keyedId) {
    const receipt = tableRequestIdForKey(keyedId, "delivery-recipients");
    const digest = createHash("sha256").update(JSON.stringify(recipients.map(row => row.idempotencyKey))).digest("hex");
    try {
      if (await tableFloor.bind(fields.venueId, receipt, digest) !== "bound") return { outcome: "uncertain" };
    } catch {
      return { outcome: "retryable" };
    }
  }
  const refused = await confirmRecipients(fields.venueId, audience, addresses, deps, store, requestId, keyedId);
  if (refused) return refused;

  const message = tableRequestOperatorEmail(venueName, fields);
  const ageAtSend = now + Math.max(0, Date.now() - startedAt) - Date.parse(stored.createdAt);
  if (!Number.isFinite(ageAtSend) || ageAtSend < 0 || ageAtSend >= MAX_PENDING_RETRY_AGE_MS) return { outcome: "uncertain" };
  const results = await emailProvider
    .send(
      recipients.map(({ to, idempotencyKey }) => ({
        to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        ...(fields.contactKind === "email" ? { replyTo: fields.contactValue } : {}),
        idempotencyKey,
      })),
    )
    .catch(() => []);

  if (!results.some((result) => result.status === "sent")) {
    if (keyedId) return { outcome: "retryable" };
    await discardQuietly(store, requestId);
    return { outcome: "not_sent", reason: "email_not_sent" };
  }

  try {
    await store.markEmailed(requestId, now, stored.revision);
  } catch (err) {
    // The email went, so the person is told it went. The log identifies the
    // pending row if its stamp fails.
    log("error", "table_request.stamp_failed", {
      requestId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return { outcome: "sent" };
}
