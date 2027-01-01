import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson } from "@/lib/boundedRequest.server";
import { isDeployedProduction } from "@/lib/deploymentEnv";
import { noopEmailProvider, selectEmailProvider } from "@/lib/emailProvider";
import { escapeHtml } from "@/lib/escapeHtml";
import { audienceChanges, subscriberCsv } from "@/lib/organiserAudience";
import { requireSupabaseAdmin } from "@/lib/supabase";
import type { Json } from "@/types/database";

const rows = z.array(z.strictObject({
  address: z.string().trim().max(254).pipe(z.email()),
  name: z.string().trim().max(60), source: z.string().trim().max(80),
  permission: z.enum(["subscribed", "withdrawn", "unknown"]),
})).min(1).max(100);
const draft = z.string().trim().min(1).max(1000);
export const audienceSchema = z.strictObject({
  kind: z.literal("audience"), id: z.string().min(1).max(80),
  action: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("status") }),
    z.strictObject({ type: z.literal("export") }),
    z.strictObject({ type: z.literal("preview"), rows }),
    z.strictObject({ type: z.literal("import"), rows, token: z.uuid() }),
    z.strictObject({ type: z.literal("previewSend"), draft }),
    z.strictObject({ type: z.literal("send"), draft, token: z.uuid() }),
  ]),
});

async function call<T>(op: string, user: string | null, input: unknown) {
  const { data, error } = await requireSupabaseAdmin().rpc("organiser_audience", {
    p_op: op, p_user: user, p_data: input as Json,
  });
  if (error) throw new Error("Subscriber storage unavailable");
  return data as T | null;
}

const missing = () => publicApiError("We can't find this list.", "NOT_FOUND", 404);
const stale = () => publicApiError("Preview the latest details before you confirm.", "CONFLICT", 409);
type Contact = { name: string; address: string };
type Result = { count: number; token?: string; rows?: z.infer<typeof rows>; stale?: boolean; full?: boolean };

export async function audienceRequest(user: string, { id, action }: z.infer<typeof audienceSchema>) {
  if (action.type === "export") {
    const contacts = await call<Contact[]>("export", user, { id });
    return contacts ? jsonNoStore({ count: contacts.length, csv: subscriberCsv(contacts) }) : missing();
  }
  if (action.type === "status") {
    const state = await call<{ count: number }>("status", user, { id });
    return state ? jsonNoStore(state) : missing();
  }
  const input = "rows" in action ? { rows: action.rows } : { draft: action.draft };
  const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const proof = { id, hash, token: "token" in action ? action.token : undefined };
  if ("rows" in action) {
    const result = await call<Result>(action.type, user, { ...proof, rows: audienceChanges(action.rows) });
    if (!result) return missing();
    if (result.stale) return stale();
    if (result.full) return publicApiError("Keep the list to 500 subscribers.", "INVALID_REQUEST", 400);
    if (!result.rows) return jsonNoStore({ count: result.count });
    const eligible = result.rows.filter(r => r.permission === "subscribed");
    return jsonNoStore({
      count: result.count, token: result.token, csv: subscriberCsv(eligible),
      withdrawn: result.rows.length - eligible.length, ignored: action.rows.length - result.rows.length,
    });
  }
  const provider = selectEmailProvider();
  const enabled = isDeployedProduction() && provider !== noopEmailProvider &&
    process.env.PUBMAX_NEWSLETTER_OWNERS?.split(",").some(owner => owner.trim() === user) === true;
  if (action.type === "previewSend") {
    const review = await call<{ count: number; token: string; limited: boolean; organiser: string }>("previewSend", user, proof);
    if (!review) return missing();
    return jsonNoStore({ ...review, ...newsletter(review.organiser, action.draft), enabled: enabled && !review.limited });
  }
  if (!enabled) return publicApiError("Newsletter sending is off.", "FORBIDDEN", 403);
  type Batch = { recipients: string[]; next: string | null; organiser: string };
  const batch = await call<Batch | { stale: true }>("send", user, proof);
  if (!batch) return missing();
  if ("stale" in batch) return stale();
  const { subject, text } = newsletter(batch.organiser, action.draft);
  const summary = { sent: 0, failed: 0, skipped: 0, next: batch.next };
  for (const recipient of batch.recipients) {
    const address = await call<string>("recipient", user, { id, recipient });
    if (!address) { summary.skipped++; continue; }
    const url = "https://pubmaxxing.com/tonight?unsubscribe=1#" + recipient;
    const key = createHash("sha256").update(action.token + recipient).digest("hex");
    const [result] = await provider.send([{
      to: address, subject, text: text + "\n\nUnsubscribe: " + url,
      html: "<p>" + escapeHtml(text).replaceAll("\n", "<br>") + '</p><p><a href="' + url + '">Unsubscribe</a></p>',
      idempotencyKey: "newsletter-" + key,
    }]);
    if (result?.status === "sent") summary.sent++;
    else if (result?.status === "skipped") summary.skipped++;
    else {
      summary.failed++;
      if (result?.status === "invalid") await call("unsubscribe", null, { token: recipient });
    }
  }
  return jsonNoStore(summary);
}

function newsletter(organiser: string, draft: string) {
  const sender = organiser.replace(/[\p{Cc}\p{Cf}]/gu, " ");
  return { subject: "News from " + sender, text: draft + "\n\nYou subscribed to updates from " + sender + "." };
}

export async function unsubscribeRequest(request: Request) {
  const input = z.strictObject({ token: z.uuid() }).safeParse(await boundedJson(request, 256).catch(() => null));
  if (!input.success) return publicApiError("Check the unsubscribe link.", "INVALID_REQUEST", 400);
  try {
    await call("unsubscribe", null, input.data);
    return jsonNoStore({ ok: true });
  } catch {
    return publicApiError("We couldn't unsubscribe. Try again.", "SERVICE_UNAVAILABLE", 503, { retryable: true });
  }
}
