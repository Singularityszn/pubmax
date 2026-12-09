import "server-only";

// Launch plan P0 item 3: tell the host about each join request, and tell the
// guest when the host lets them in.
//
// Delivery is best effort and must not fail the completed join write.
// Missing email keys do not prevent the in-app attempt. Storage or recipient
// lookup failures can prevent delivery. lib/emailProvider.ts owns email delivery.
//
// NO ADDRESS LEAVES. The recipient's address is read from Supabase Auth through
// the service role and handed to the email seam alone. It is never returned
// to a browser and never logged.

import { after } from "next/server";

import { readCrewInvitationInbox } from "@/lib/crewInvitationInbox.server";
import { selectEmailProvider, type EmailProvider } from "@/lib/emailProvider";
import { log } from "@/lib/log";
import type { NewNotification } from "@/lib/notifications";
import { notificationsStore } from "@/lib/notificationsStore";
import { messageNotificationSenderAllowed } from "@/lib/messageNotifications.server";
import { alertPersonName, alertPushLimited } from "@/lib/planCrewAlerts.server";
import { profileStore, type ProfileRecord } from "@/lib/profileStore";
import { fireAndForgetPush, notifyAccount, type AccountPushPayloads, type PushDispatchSummary } from "@/lib/pushSender";
import { socialAccountVerified } from "@/lib/socialAccessServer";
import type { SocialCrewPublicPreviewSource, SocialCrewReadDTO } from "@/lib/socialCrew";
import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";
import { escapeHtml } from "@/lib/escapeHtml";
import { crewInvitePath, crewPath } from "@/lib/socialCrewsUi";

type CrewJoinNoticeKind = "crew_join_request" | "crew_join_accepted";

export type CrewJoinNotice = {
  kind: CrewJoinNoticeKind;
  recipientHandle: string;
  actorHandle: string;
  crewId: string;
  crewTitle: string;
  /** The join request ID for both a request and its acceptance. Keys the email once per kind. */
  eventId: string;
};

export type CrewJoinNoticeDeps = {
  emit: (input: NewNotification) => Promise<boolean>;
  recipientAddress: (handle: string) => Promise<string | null>;
  emailProvider: () => EmailProvider;
  origin: string;
};

export type CrewJoinNoticeOutcome = { inApp: boolean; email: "sent" | "not_sent" };

type ReadCrew = () => Promise<SocialCrewReadDTO>;

/** The address on the account that owns a handle, or null. Keyless answers null. */
async function accountAddressForHandle(handle: string): Promise<string | null> {
  if (!handle || !isSupabaseConfigured()) return null;
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  const { data: profile, error } = await admin
    .from("profiles")
    .select("user_id")
    .eq("handle", handle)
    .is("tombstoned_at", null)
    .maybeSingle();
  const userId = (profile as { user_id?: unknown } | null)?.user_id;
  if (error || typeof userId !== "string" || !userId) return null;
  const { data, error: authError } = await admin.auth.admin.getUserById(userId);
  if (authError) return null;
  return data.user?.email?.trim() || null;
}

/** The email for one notice: plain text plus the same lines as inline-styled HTML. */
function crewJoinNoticeEmail(
  notice: CrewJoinNotice,
  origin: string,
): { subject: string; text: string; html: string } {
  const url = `${origin}/social/crews/${encodeURIComponent(notice.crewId)}`;
  const actor = `@${notice.actorHandle}`;
  const request = notice.kind === "crew_join_request";
  const subject = request
    ? `${actor} asked to join ${notice.crewTitle}`
    : `You're in: ${notice.crewTitle}`;
  const lines = request
    ? [
      `${actor} asked to join your crawl, ${notice.crewTitle}.`,
      "Let them in or say no on the crawl page.",
    ]
    : [
      `${actor} let you into ${notice.crewTitle}.`,
      "The crawl page has the plan and who is going.",
    ];
  const footer = request
    ? "You get this email because you host this crawl on PUBMAXX."
    : "You get this email because you asked to join this crawl on PUBMAXX.";
  const paragraph = (text: string) =>
    `<p style="margin:0 0 12px;font-family:Arial,sans-serif;font-size:15px;line-height:1.4">${text}</p>`;
  return {
    subject,
    text: [...lines, url, footer].join("\n\n"),
    html: [
      ...lines.map((line) => paragraph(escapeHtml(line))),
      paragraph(`<a href="${escapeHtml(url)}">Open the crawl</a>`),
      paragraph(escapeHtml(footer)),
    ].join(""),
  };
}

/** Deliver one notice: the inbox row, then the email. Never throws. */
export async function deliverCrewJoinNotice(
  notice: CrewJoinNotice,
  deps: CrewJoinNoticeDeps,
): Promise<CrewJoinNoticeOutcome> {
  const inApp = await deps.emit({
    recipientHandle: notice.recipientHandle,
    actorHandle: notice.actorHandle,
    kind: notice.kind,
    subjectRef: notice.crewId,
    subjectLabel: notice.crewTitle,
  }).catch(() => false);

  let email: CrewJoinNoticeOutcome["email"] = "not_sent";
  try {
    const to = await deps.recipientAddress(notice.recipientHandle);
    if (to) {
      const message = crewJoinNoticeEmail(notice, deps.origin);
      const [result] = await deps.emailProvider().send([{
        to,
        ...message,
        idempotencyKey: `crew-join:${notice.kind}:${notice.eventId}`,
      }]);
      if (result?.status === "sent") email = "sent";
    }
  } catch (error) {
    log("warn", "crew_join_notice.email_failed", {
      kind: notice.kind,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return { inApp, email };
}

/** A request goes to the crew's host. */
export async function crewJoinRequestNotice(
  read: () => Promise<Pick<SocialCrewPublicPreviewSource, "hostHandle" | "title"> | null>,
  requester: { handle: string },
  crewId: string,
  requestId: string,
): Promise<CrewJoinNotice | null> {
  const crew = await read().catch(() => null);
  if (!crew?.hostHandle) return null;
  return {
    kind: "crew_join_request",
    recipientHandle: crew.hostHandle,
    actorHandle: requester.handle,
    crewId,
    crewTitle: crew.title,
    eventId: requestId,
  };
}

/** An acceptance goes to the member identified by the host's decision. */
export async function crewJoinAcceptedNotice(
  read: ReadCrew,
  host: { handle: string },
  crewId: string,
  memberId: string,
  requestId: string,
): Promise<CrewJoinNotice | null> {
  const crew = await read().catch(() => null);
  if (crew?.kind !== "member") return null;
  const member = crew.members.find((candidate) => candidate.memberId === memberId);
  if (!member) return null;
  return {
    kind: "crew_join_accepted",
    recipientHandle: member.handle,
    actorHandle: host.handle,
    crewId,
    crewTitle: crew.title,
    eventId: requestId,
  };
}

async function crewPushRecipient(
  actor: ProfileRecord | null,
  recipient: ProfileRecord | null,
): Promise<string | null> {
  if (!actor || !recipient?.userId || !await messageNotificationSenderAllowed(actor, recipient)) return null;
  return await socialAccountVerified(recipient.userId) ? recipient.userId : null;
}

async function pushCrewAlert(crewId: string, userId: string, payloads: AccountPushPayloads): Promise<PushDispatchSummary | null> {
  return notifyAccount(userId, payloads, async () => !await alertPushLimited(`crew-push:${crewId}:${userId}`));
}

async function pushCrewJoinNotice(notice: CrewJoinNotice): Promise<void> {
  if (notice.kind !== "crew_join_request") return;
  const profiles = profileStore();
  const [actor, recipient] = await Promise.all([
    profiles.getByHandle(notice.actorHandle),
    profiles.getByHandle(notice.recipientHandle),
  ]);
  const recipientUserId = await crewPushRecipient(actor, recipient);
  if (!actor || !recipientUserId) return;
  const threadId = `crew:${notice.crewId}`;
  const data = { kind: notice.kind, url: crewPath(notice.crewId) };
  await pushCrewAlert(notice.crewId, recipientUserId, {
    web: { title: "Join request", body: `${alertPersonName(actor)} asked to join your crawl.`, threadId, data },
    native: { title: alertPersonName(actor), body: "Join request", threadId, data },
  });
}

/**
 * Deliver a notice after the response. The join write has already succeeded,
 * so the person never waits on a read, an inbox write or an email.
 */
export function deferCrewJoinNotice(build: () => Promise<CrewJoinNotice | null>, origin: string): void {
  after(async () => {
    try {
      const notice = await build();
      if (!notice) return;
      await Promise.all([
        deliverCrewJoinNotice(notice, {
          emit: (input) => notificationsStore().emit(input),
          recipientAddress: (handle) => accountAddressForHandle(handle).catch(() => null),
          emailProvider: selectEmailProvider,
          origin,
        }),
        pushCrewJoinNotice(notice).catch(() => log("warn", "crew_join_notice.push_failed", { kind: notice.kind })),
      ]);
    } catch (error) {
      log("warn", "crew_join_notice.failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
}

export function deferCrewInvitationPush(
  actorProfileId: string,
  recipientProfileId: string,
  crewId: string,
  invitationId: string,
): void {
  fireAndForgetPush(async () => {
    const profiles = profileStore();
    const [actor, recipient] = await Promise.all([
      profiles.getById(actorProfileId),
      profiles.getById(recipientProfileId),
    ]);
    const recipientUserId = await crewPushRecipient(actor, recipient);
    if (!actor || !recipientUserId) return;
    const pending = await readCrewInvitationInbox(recipientUserId, { crewId, invitationId });
    if (!pending?.some((invite) => invite.crewId === crewId && invite.invitationId === invitationId)) return;

    const threadId = `crew-invite:${invitationId}`;
    const data = { kind: "crew_invitation", url: crewInvitePath(crewId, invitationId) };
    await pushCrewAlert(crewId, recipientUserId, {
      web: { title: "You're invited", body: `${alertPersonName(actor)} invited you to a crawl.`, threadId, data },
      native: { title: alertPersonName(actor), body: "Crawl invite", threadId, data },
    });
  });
}
