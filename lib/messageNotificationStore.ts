import "server-only";

import { createHash } from "node:crypto";

import { admin, selectStore } from "@/lib/storeBackend";
import { messagePushTokenKey } from "@/lib/messagePushToken";

type MessageNotificationPreferences = { enabled: boolean; preview: boolean };
const DEFAULTS: MessageNotificationPreferences = { enabled: false, preview: false };

type Store = {
  preferences(userId: string): Promise<MessageNotificationPreferences>;
  savePreferences(userId: string, prefs: MessageNotificationPreferences): Promise<void>;
  followerTargets(userId: string): Promise<string[]>;
  /** Message-bound devices that may also receive Plan, host RSVP, Crew and
   * start-change alerts: message alerts on, an active session, and no Plan alert opt-out. */
  planAlertTargets(userId: string): Promise<string[]>;
  planAlertsOff(userId: string): Promise<boolean>;
  setPlanAlertsOff(userId: string, off: boolean): Promise<void>;
  muted(userId: string, conversationId: string): Promise<boolean>;
  setMuted(userId: string, conversationId: string, muted: boolean): Promise<void>;
  saveToken(userId: string, token: string, sessionId: string, sequence: number): Promise<void>;
  removeToken(userId: string, token: string): Promise<void>;
  tokens(userId: string): Promise<string[]>;
  registered(userId: string, fingerprint: string): Promise<boolean>;
  targets(userId: string, conversationId: string): Promise<string[]>;
  startPresence(userId: string, token: string, sessionId: string): Promise<number | null>;
  presence(userId: string, token: string, conversationId: string | null, sessionId: string, activityId: number, revision: number): Promise<boolean>;
  release(token: string, sequence: number, sessionId?: string): Promise<void>;
  previewAllowed(token: string, userId: string, messageId: string, sessionId: string): Promise<boolean>;
  sessionActive(userId: string, sessionId: string): Promise<boolean>;
  claim(userId: string, messageId: string): Promise<boolean>;
};

function endpointHash(token: string): string {
  const key = messagePushTokenKey(token);
  if (!key) throw new Error("Invalid message push subscription");
  return createHash("sha256").update(key).digest("hex");
}

const prefsTable = "message_notification_preferences";
const tokensTable = "message_push_subscriptions";
const mutesTable = "message_notification_mutes";
const claimsTable = "message_notification_claims";

// Before migration 0302 the opt-out column is missing. Reads then fail closed,
// so message-bound devices get no Plan alerts, and writes have nothing to keep.
function missingPlanAlertsOff(error: { code?: string; message?: string }): boolean {
  return (error.code === "42703" || error.code === "PGRST204") && (error.message ?? "").includes("plan_alerts_off");
}

const durableMessageNotificationStore: Store = {
  async preferences(userId) {
    const { data, error } = await admin().from(prefsTable).select("enabled, preview").eq("user_id", userId).maybeSingle();
    if (error) throw error;
    return data ? { enabled: data.enabled === true, preview: data.preview === true } : { ...DEFAULTS };
  },
  async savePreferences(userId, prefs) {
    const { error } = await admin().from(prefsTable).upsert({ user_id: userId, ...prefs });
    if (error) throw error;
  },
  async followerTargets(userId) {
    const { data, error } = await admin().rpc("new_follower_push_targets", { p_user_id: userId });
    if (error) throw error;
    return (data ?? []).map((row: { token: string }) => row.token);
  },
  async planAlertTargets(userId) {
    try {
      const { data, error } = await admin().from(prefsTable).select("plan_alerts_off").eq("user_id", userId).maybeSingle();
      if (error) throw error;
      return data?.plan_alerts_off === true ? [] : this.followerTargets(userId);
    } catch (error) {
      if (missingPlanAlertsOff(error as { code?: string; message?: string })) return [];
      throw error;
    }
  },
  async planAlertsOff(userId) {
    const { data, error } = await admin().from(prefsTable).select("plan_alerts_off").eq("user_id", userId).maybeSingle();
    if (error) {
      if (missingPlanAlertsOff(error)) return false;
      throw error;
    }
    return data?.plan_alerts_off === true;
  },
  async setPlanAlertsOff(userId, off) {
    const { error } = await admin().from(prefsTable).upsert({ user_id: userId, plan_alerts_off: off }, { onConflict: "user_id" });
    // Before migration 0302 an opt-out cannot be stored, so it must not be acknowledged.
    if (error && (off || !missingPlanAlertsOff(error))) throw error;
  },
  async muted(userId, conversationId) {
    const { data, error } = await admin().from(mutesTable).select("conversation_id").eq("user_id", userId).eq("conversation_id", conversationId).maybeSingle();
    if (error) throw error;
    return Boolean(data);
  },
  async setMuted(userId, conversationId, muted) {
    const query = muted
      ? admin().from(mutesTable).upsert({ user_id: userId, conversation_id: conversationId })
      : admin().from(mutesTable).delete().eq("user_id", userId).eq("conversation_id", conversationId);
    const { error } = await query;
    if (error) throw error;
  },
  async saveToken(userId, token, sessionId, sequence) {
    const { data, error } = await admin().rpc("message_notification_bind_ordered", {
      p_user_id: userId, p_session_id: sessionId, p_endpoint_hash: endpointHash(token), p_token: token, p_sequence: sequence,
    });
    if (error) throw error;
    if (data !== true) throw new Error("Another binding owns this device.");
  },
  async removeToken(userId, token) {
    const { error } = await admin().from(tokensTable).delete().eq("endpoint_hash", endpointHash(token)).eq("user_id", userId);
    if (error) throw error;
  },
  async tokens(userId) {
    const { data, error } = await admin().from(tokensTable).select("token").eq("user_id", userId).order("updated_at", { ascending: false }).limit(20);
    if (error) throw error;
    return (data ?? []).map((row) => String(row.token));
  },
  async targets(userId, conversationId) {
    const { data, error } = await admin().rpc("message_notification_targets", { p_user_id: userId, p_conversation_id: conversationId });
    if (error) throw error;
    return (data ?? []).map((row: { token: string }) => row.token);
  },
  async registered(userId, fingerprint) {
    const { data, error } = await admin().from(tokensTable).select("endpoint_hash").eq("endpoint_hash", fingerprint).eq("user_id", userId).maybeSingle();
    if (error) throw error;
    return Boolean(data);
  },
  async startPresence(userId, token, sessionId) {
    const { data, error } = await admin().rpc("message_notification_presence_start", {
      p_user_id: userId, p_session_id: sessionId, p_endpoint_hash: endpointHash(token), p_token: token,
    });
    if (error) throw error;
    return typeof data === "number" && Number.isSafeInteger(data) && data > 0 ? data : null;
  },
  async presence(userId, token, conversationId, sessionId, activityId, revision) {
    const { data, error } = await admin().rpc("message_notification_presence", {
      p_user_id: userId, p_endpoint_hash: endpointHash(token), p_token: token, p_session_id: sessionId,
      p_conversation_id: conversationId, p_activity_id: activityId, p_revision: revision,
    });
    if (error) throw error;
    return Boolean(data);
  },
  async release(token, sequence, sessionId) {
    const { error } = await admin().rpc("message_notification_release", {
      p_endpoint_hash: endpointHash(token), p_token: token, p_sequence: sequence, p_session_id: sessionId ?? null,
    });
    if (error) throw error;
  },
  async previewAllowed(token, userId, messageId, sessionId) {
    const { data, error } = await admin().from(tokensTable).select("user_id").eq("endpoint_hash", endpointHash(token)).eq("token", token).eq("user_id", userId).eq("session_id", sessionId).maybeSingle();
    if (error) throw error;
    if (!data) return false;
    const { data: claim, error: claimError } = await admin().from(claimsTable).select("message_id").eq("user_id", userId).eq("message_id", messageId).maybeSingle();
    if (claimError) throw claimError;
    return Boolean(claim);
  },
  async sessionActive(userId, sessionId) {
    const { data, error } = await admin().rpc("message_notification_session_active", { p_user_id: userId, p_session_id: sessionId });
    if (error) throw error;
    return data === true;
  },
  async claim(userId, messageId) {
    const { data, error } = await admin().from(claimsTable).upsert(
      { user_id: userId, message_id: messageId },
      { onConflict: "user_id,message_id", ignoreDuplicates: true },
    ).select("message_id");
    if (error) throw error;
    return (data ?? []).length === 1;
  },
};

const preferences = new Map<string, MessageNotificationPreferences>();
const tokens = new Map<string, { userId: string; token: string; sessionId: string; sequence: number; conversationId?: string | null; lastSeen?: number; activityId?: number; revision?: number; generation?: number }>();
const mutes = new Set<string>();
const claims = new Set<string>();
const planAlertOptOuts = new Set<string>();
export const memoryMessageNotificationStore: Store = {
  async preferences(userId) { return { ...(preferences.get(userId) ?? DEFAULTS) }; },
  async savePreferences(userId, prefs) { preferences.set(userId, { ...prefs }); },
  async followerTargets(userId) {
    return (await this.preferences(userId)).enabled ? this.tokens(userId) : [];
  },
  async planAlertTargets(userId) {
    return planAlertOptOuts.has(userId) ? [] : this.followerTargets(userId);
  },
  async planAlertsOff(userId) { return planAlertOptOuts.has(userId); },
  async setPlanAlertsOff(userId, off) {
    if (off) planAlertOptOuts.add(userId);
    else planAlertOptOuts.delete(userId);
  },
  async muted(userId, conversationId) { return mutes.has(`${userId}:${conversationId}`); },
  async setMuted(userId, conversationId, muted) {
    const key = `${userId}:${conversationId}`;
    if (muted) mutes.add(key);
    else mutes.delete(key);
  },
  async saveToken(userId, token, sessionId, sequence) {
    const key = endpointHash(token);
    const previous = tokens.get(key);
    const same = previous?.userId === userId && previous.sessionId === sessionId;
    if (previous && (previous.token !== token || previous.sequence >= sequence)) {
      if (same && previous.token === token) return;
      throw new Error("Another binding owns this device.");
    }
    if (previous && same) previous.sequence = sequence;
    else tokens.set(key, { userId, token, sessionId, sequence });
  },
  async removeToken(userId, token) {
    const key = endpointHash(token);
    if (tokens.get(key)?.userId === userId) tokens.delete(key);
  },
  async tokens(userId) { return [...tokens.values()].filter((row) => row.userId === userId).map((row) => row.token).slice(-20); },
  async targets(userId, conversationId) { return [...tokens.values()].filter((row) => row.userId === userId && (row.conversationId !== conversationId || (row.lastSeen ?? 0) < Date.now() - 30_000)).map((row) => row.token).slice(-20); },
  async registered(userId, fingerprint) { return tokens.get(fingerprint)?.userId === userId; },
  async startPresence(userId, token, sessionId) {
    const row = tokens.get(endpointHash(token));
    if (row?.userId !== userId || row.token !== token || row.sessionId !== sessionId) return null;
    const next = Math.max(row.generation ?? 0, row.activityId ?? 0) + 1;
    if (!Number.isSafeInteger(next)) return null;
    row.generation = next;
    return next;
  },
  async presence(userId, token, conversationId, sessionId, activityId, revision) {
    const row = tokens.get(endpointHash(token));
    if (row?.userId !== userId || row.token !== token || row.sessionId !== sessionId || !Number.isSafeInteger(activityId) || !Number.isSafeInteger(revision) || activityId <= 0 || revision <= 0
      || activityId > (row.generation ?? 0) || activityId < (row.activityId ?? 0) || (activityId === row.activityId && revision <= (row.revision ?? 0))) return false;
    row.revision = revision;
    row.activityId = activityId;
    row.conversationId = conversationId;
    row.lastSeen = Date.now();
    return true;
  },
  async release(token, sequence, sessionId) {
    const key = endpointHash(token);
    const row = tokens.get(key);
    if (row?.token === token && row.sequence < sequence && (!sessionId || row.sessionId === sessionId)) tokens.delete(key);
  },
  async previewAllowed(token, userId, messageId, sessionId) {
    const row = tokens.get(endpointHash(token));
    return row?.token === token && row.userId === userId && row.sessionId === sessionId && claims.has(`${userId}:${messageId}`);
  },
  async sessionActive(userId, sessionId) { return Boolean(userId && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(sessionId)); },
  async claim(userId, messageId) {
    const key = `${userId}:${messageId}`;
    if (claims.has(key)) return false;
    claims.add(key);
    return true;
  },
};

export function messageNotificationStore(): Store {
  return selectStore(memoryMessageNotificationStore, durableMessageNotificationStore);
}
