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
import { tableRequestOperatorEmail, type TableRequest, type TableRequestFields } from "@/lib/tableRequests";
import { tableFloor, tableRequestsStore, type TableRequestsStore } from "@/lib/tableRequestsStore";
import { venueOperatorsStore } from "@/lib/venueOperatorsStore";

type TableRequestNotSentReason =
  | "no_operator"
  | "no_operator_address"
  | "email_not_sent";

export type TableRequestDeliveryOutcome =
  | { outcome: "sent" }
  | { outcome: "retryable" }
  | { outcome: "not_sent"; reason: TableRequestNotSentReason };

export type TableRequestDeliveryDeps = {
  verifiedOperatorAccountIds: (venueId: string) => Promise<string[]>;
  operatorAddress: (accountId: string) => Promise<string | null>;
  emailProvider: () => EmailProvider;
  store: () => TableRequestsStore;
};

/** At most this many operators are emailed for one request. */
const MAX_OPERATOR_RECIPIENTS = 3;
const MAX_PENDING_RETRY_AGE_MS = 23 * 60 * 60 * 1000;

const DEFAULT_DEPS: TableRequestDeliveryDeps = {
  verifiedOperatorAccountIds: (venueId) => venueOperatorsStore().verifiedOperatorAccountIds(venueId),
  operatorAddress: operatorAccountAddress,
  emailProvider: selectEmailProvider,
  store: tableRequestsStore,
};

async function operatorAddresses(
  venueId: string,
  deps: TableRequestDeliveryDeps,
): Promise<{ operators: number; addresses: string[] }> {
  const operators = (await deps.verifiedOperatorAccountIds(venueId)).slice(0, MAX_OPERATOR_RECIPIENTS);
  const addresses = (
    await Promise.all(operators.map((id) => deps.operatorAddress(id)))
  ).map(normalizeEmail).filter(Boolean);
  return { operators: operators.length, addresses: [...new Set(addresses)] };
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

// A claim can end while the recipient addresses or the durable send attempt are being resolved.
async function checkOptIn(
  venueId: string, revision: number, store: TableRequestsStore, requestId: string, keyedId?: string,
): Promise<TableRequestDeliveryOutcome | null> {
  const floor = await tableFloor.read(venueId).catch(() => null);
  if (floor?.open && floor.revision === revision) return null;
  if (keyedId) return { outcome: "retryable" };
  await discardQuietly(store, requestId);
  return floor ? { outcome: "not_sent", reason: "no_operator" } : { outcome: "retryable" };
}

export async function deliverTableRequest(
  fields: TableRequestFields,
  venueName: string,
  optInRevision: number,
  deps: TableRequestDeliveryDeps = DEFAULT_DEPS,
  now: number = Date.now(),
  requestKey: string | null = null,
): Promise<TableRequestDeliveryOutcome> {
  const keyedId = requestKey ? tableRequestIdForKey(fields.requesterUserId, requestKey) : undefined;
  let store: TableRequestsStore;
  let stored: TableRequest | undefined;
  const startedAt = Date.now();
  try {
    store = deps.store();
    if (keyedId) {
      const existing = await store.findForRequester(keyedId, fields.requesterUserId);
      stored = existing ?? await store.create(fields, now, keyedId, "resolving");
      const terminal = terminalOutcome(stored);
      if (terminal) return terminal;
    }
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

  let recipients: Awaited<ReturnType<typeof operatorAddresses>>;
  try {
    recipients = await operatorAddresses(fields.venueId, deps);
  } catch {
    return reconcileNotSent(store, stored);
  }
  const { operators, addresses } = recipients;
  if (operators === 0 || addresses.length === 0) {
    return reconcileNotSent(
      store, stored,
      operators === 0 ? "no_operator" : "no_operator_address",
    );
  }

  let requestId: string;
  try {
    stored ??= await store.create(fields, now);
    requestId = stored.id;
    const age = now + Math.max(0, Date.now() - startedAt) - Date.parse(stored.createdAt);
    if (!Number.isFinite(age) || age < 0 || age >= MAX_PENDING_RETRY_AGE_MS) {
      return { outcome: "retryable" };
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

  const refused = await checkOptIn(fields.venueId, optInRevision, store, requestId, keyedId);
  if (refused) return refused;

  const message = tableRequestOperatorEmail(venueName, fields);
  const results = await emailProvider
    .send(
      addresses.map((to) => ({
        to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        ...(fields.contactKind === "email" ? { replyTo: fields.contactValue } : {}),
        idempotencyKey: `table-request:${requestId}:${createHash("sha256").update(to).digest("hex")}`,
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
