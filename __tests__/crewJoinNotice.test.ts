// Launch plan P0 item 3: the host hears about each join request, and the
// guest hears when the host lets them in. Each notice is an in-app
// notification plus an email through the one email seam. Without email keys
// the in-app notice still lands and nothing throws.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PushProvider } from "@/lib/pushProvider";

vi.mock("server-only", () => ({}));

const lifecycle = vi.hoisted(() => ({
  after: vi.fn<(task: Promise<unknown> | (() => Promise<unknown>)) => void>(),
  send: vi.fn<PushProvider["send"]>(async (tokens) => tokens.map((token) => ({ token, status: "sent" }))),
  readPending: vi.fn<typeof import("@/lib/crewInvitationInbox.server").readCrewInvitationInbox>(),
  socialVerified: vi.fn<typeof import("@/lib/socialAccessServer").socialAccountVerified>(),
}));
vi.mock("@/lib/crewInvitationInbox.server", () => ({ readCrewInvitationInbox: lifecycle.readPending }));
vi.mock("@/lib/socialAccessServer", () => ({ socialAccountVerified: lifecycle.socialVerified }));
vi.mock("@/lib/pushProvider", async (original) => ({
  ...await original<typeof import("@/lib/pushProvider")>(),
  selectPushProvider: () => ({ send: lifecycle.send }),
}));

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: lifecycle.after,
}));

import {
  crewJoinAcceptedNotice,
  crewJoinRequestNotice,
  deferCrewInvitationPush,
  deferCrewJoinNotice,
  deliverCrewJoinNotice,
  type CrewJoinNotice,
  type CrewJoinNoticeDeps,
} from "@/lib/crewJoinNotice.server";
import { createResendEmailProvider, noopEmailProvider, type EmailProvider } from "@/lib/emailProvider";
import {
  __resetMemoryNotifications,
  memoryNotificationsStore,
} from "@/lib/notificationsStore";
import { __resetMemoryProfiles, __seedMemoryOwnedProfile } from "@/lib/profileStore";
import { __resetMemoryPushTokens, memoryPushTokenStore } from "@/lib/pushTokenStore";
import { clearSocialMemoryBlocks, setSocialMemoryBlock, setSocialMemoryMute } from "@/lib/socialBlockMemory";
import { __resetPintDrops } from "@/lib/pintDrops";
import type { SocialCrewPageDTO, SocialCrewPublicPreviewSource, SocialCrewReadDTO } from "@/lib/socialCrew";

const CREW = "4f6b0c1e-2a7d-4c55-9a3e-1b2c3d4e5f60";
const REQUEST = "5a6b0c1e-2a7d-4c55-9a3e-1b2c3d4e5f61";
const MEMBER = "6b6b0c1e-2a7d-4c55-9a3e-1b2c3d4e5f62";
const ORIGIN = "https://pubmaxxing.com";

const requestNotice: CrewJoinNotice = {
  kind: "crew_join_request",
  recipientHandle: "soho_host",
  actorHandle: "new_face",
  crewId: CREW,
  crewTitle: "Thursday in Soho",
  eventId: REQUEST,
};

type Sent = Parameters<EmailProvider["send"]>[0][number];

function resendStub(status = 200): { provider: EmailProvider; sent: Sent[]; bodies: unknown[] } {
  const sent: Sent[] = [];
  const bodies: unknown[] = [];
  const provider = createResendEmailProvider({
    config: () => ({ apiKey: "re_test_key", from: "PUBMAXX <hello@pubmaxxing.com>" }),
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify(status < 300 ? { id: "email-1" } : { name: "internal_server_error" }), { status });
    },
  });
  return {
    sent,
    bodies,
    provider: {
      send: async (messages) => {
        sent.push(...messages);
        return provider.send(messages);
      },
    },
  };
}

function deps(overrides: Partial<CrewJoinNoticeDeps> = {}): CrewJoinNoticeDeps {
  return {
    emit: (input) => memoryNotificationsStore.emit(input),
    recipientAddress: async (handle) => (handle === "soho_host" ? "host@example.com" : handle === "new_face" ? "guest@example.com" : null),
    emailProvider: () => noopEmailProvider,
    origin: ORIGIN,
    ...overrides,
  };
}

beforeEach(() => {
  __resetMemoryNotifications();
  __resetMemoryProfiles();
  __resetMemoryPushTokens();
  clearSocialMemoryBlocks();
  __resetPintDrops();
  __seedMemoryOwnedProfile("new_face", "guest-account");
  __seedMemoryOwnedProfile("soho_host", "host-account");
  lifecycle.after.mockReset();
  lifecycle.send.mockClear();
  lifecycle.readPending.mockResolvedValue([]);
  lifecycle.socialVerified.mockReset();
  lifecycle.socialVerified.mockResolvedValue(true);
});

async function finishDelivery(): Promise<unknown> {
  const [effect] = lifecycle.after.mock.calls[0]!;
  return typeof effect === "function" ? effect() : effect;
}

describe("request lifecycle delivery", () => {
  it("waits for the response lifecycle before building and delivering a keyless notice", async () => {
    const build = vi.fn(async () => requestNotice);
    deferCrewJoinNotice(build, ORIGIN);

    expect(build).not.toHaveBeenCalled();
    expect((await memoryNotificationsStore.list("soho_host")).unread).toBe(0);
    await finishDelivery();
    expect((await memoryNotificationsStore.list("soho_host")).unread).toBe(1);
    expect(lifecycle.send).not.toHaveBeenCalled();
  });

  it("pushes a join request to the opted-in host but not an approval to the guest", async () => {
    for (const [token, platform, account] of [
      ["host-web", "web", "host-account"], ["host-phone", "android", "host-account"], ["guest-web", "web", "guest-account"],
    ] as const) {
      await memoryPushTokenStore.writePlanOwner(
        { token, platform }, account, 1, account, undefined, 0,
      );
    }
    deferCrewJoinNotice(async () => requestNotice, ORIGIN);
    await finishDelivery();
    lifecycle.after.mockClear();
    deferCrewJoinNotice(async () => ({
      ...requestNotice, kind: "crew_join_accepted", actorHandle: "soho_host", recipientHandle: "new_face",
    }), ORIGIN);
    await finishDelivery();
    expect((await memoryNotificationsStore.list("new_face")).unread).toBe(1);
    expect(lifecycle.send).toHaveBeenCalledTimes(2);
    expect(lifecycle.send).toHaveBeenCalledWith(["host-web"], expect.objectContaining({
      body: "@new_face asked to join your crawl.",
      data: { kind: "crew_join_request", url: `/social/crews/${CREW}` },
    }));
    expect(lifecycle.send).toHaveBeenCalledWith(["host-phone"], {
      title: "@new_face",
      body: "Join request",
      threadId: `crew:${CREW}`,
      data: { kind: "crew_join_request", url: `/social/crews/${CREW}` },
    });
  });

  it.each(["blocks", "is muted by"] as const)("keeps Activity but suppresses the push if the actor %s the recipient", async (relation) => {
    const actor = __seedMemoryOwnedProfile("new_face", "guest-account");
    const recipient = __seedMemoryOwnedProfile("soho_host", "host-account");
    if (relation === "blocks") setSocialMemoryBlock(actor.id, recipient.id, true);
    else setSocialMemoryMute(recipient.id, actor.id, true);
    await memoryPushTokenStore.writePlanOwner(
      { token: "host-web", platform: "web" }, "host-account", 1, "host-session", undefined, 0,
    );
    deferCrewJoinNotice(async () => requestNotice, ORIGIN);
    await finishDelivery();
    expect((await memoryNotificationsStore.list("soho_host")).unread).toBe(1);
    expect(lifecycle.send).not.toHaveBeenCalled();
  });

  it("pushes a repeat join request to the host once in the window", async () => {
    await memoryPushTokenStore.writePlanOwner(
      { token: "host-web", platform: "web" }, "host-account", 1, "host-session", undefined, 0,
    );
    for (const eventId of ["first-request", "second-request"]) {
      lifecycle.after.mockClear();
      deferCrewJoinNotice(async () => ({ ...requestNotice, eventId }), ORIGIN);
      await finishDelivery();
    }
    expect((await memoryNotificationsStore.list("soho_host")).unread).toBe(2);
    expect(lifecycle.send).toHaveBeenCalledOnce();
  });

  it.each([true, false])("pushes to the invitee only while their invitation is active (%s)", async (active) => {
    const host = __seedMemoryOwnedProfile("soho_host", "host-account");
    const guest = __seedMemoryOwnedProfile("new_face", "guest-account");
    for (const account of ["host-account", "guest-account"]) {
      await memoryPushTokenStore.writePlanOwner(
        { token: `${account}-web`, platform: "web" }, account, 1, account, undefined, 0,
      );
    }
    await memoryPushTokenStore.writePlanOwner(
      { token: "guest-phone", platform: "ios" }, "guest-account", 1, "guest-account", undefined, 0,
    );
    lifecycle.readPending.mockImplementation(async (account) => active && account === "guest-account" ? [{
      crewId: CREW, invitationId: REQUEST, hostHandle: host.handle, title: requestNotice.crewTitle,
    }] : []);

    deferCrewInvitationPush(host.id, guest.id, CREW, REQUEST);
    await finishDelivery();

    if (active) {
      expect(lifecycle.send).toHaveBeenCalledTimes(2);
      expect(lifecycle.send).toHaveBeenCalledWith(["guest-account-web"], expect.objectContaining({
        body: "@soho_host invited you to a crawl.",
        data: { kind: "crew_invitation", url: `/social/crews/${CREW}?invitation=${REQUEST}` },
      }));
      expect(lifecycle.send).toHaveBeenCalledWith(["guest-phone"], {
        title: "@soho_host",
        body: "Crawl invite",
        threadId: `crew-invite:${REQUEST}`,
        data: { kind: "crew_invitation", url: `/social/crews/${CREW}?invitation=${REQUEST}` },
      });
    } else {
      expect(lifecycle.send).not.toHaveBeenCalled();
    }
  });

  it.each(["join request", "invitation"] as const)("sends no %s push to a recipient who fails the Social check", async (kind) => {
    const host = __seedMemoryOwnedProfile("soho_host", "host-account");
    const guest = __seedMemoryOwnedProfile("new_face", "guest-account");
    for (const account of ["host-account", "guest-account"]) {
      await memoryPushTokenStore.writePlanOwner(
        { token: `${account}-web`, platform: "web" }, account, 1, account, undefined, 0,
      );
    }
    lifecycle.readPending.mockResolvedValue([{
      crewId: CREW, invitationId: REQUEST, hostHandle: host.handle, title: requestNotice.crewTitle,
    }]);
    const recipient = kind === "join request" ? "host-account" : "guest-account";
    lifecycle.socialVerified.mockImplementation(async (userId) => userId !== recipient);

    if (kind === "join request") deferCrewJoinNotice(async () => requestNotice, ORIGIN);
    else deferCrewInvitationPush(host.id, guest.id, CREW, REQUEST);
    await finishDelivery();

    expect(lifecycle.socialVerified).toHaveBeenCalledWith(recipient);
    expect(lifecycle.send).not.toHaveBeenCalled();
    if (kind === "join request") expect((await memoryNotificationsStore.list("soho_host")).unread).toBe(1);
  });

  it("contains a failed notice read inside the lifecycle callback", async () => {
    deferCrewJoinNotice(async () => { throw new Error("read failed"); }, ORIGIN);

    await expect(finishDelivery()).resolves.toBeUndefined();
    expect((await memoryNotificationsStore.list("soho_host")).unread).toBe(0);
  });
});

describe("delivering a crew join notice", () => {
  it("puts the request in the host's inbox and emails the host once, with a link to the crew", async () => {
    const resend = resendStub();
    const outcome = await deliverCrewJoinNotice(requestNotice, deps({ emailProvider: () => resend.provider }));

    expect(outcome).toEqual({ inApp: true, email: "sent" });
    const inbox = await memoryNotificationsStore.list("soho_host");
    expect(inbox.unread).toBe(1);
    expect(inbox.notifications[0]).toMatchObject({
      kind: "crew_join_request",
      actorHandle: "new_face",
      subjectRef: CREW,
      subjectLabel: "Thursday in Soho",
    });
    expect(resend.sent).toHaveLength(1);
    expect(resend.sent[0]!.to).toBe("host@example.com");
    expect(resend.sent[0]!.idempotencyKey).toBe(`crew-join:crew_join_request:${REQUEST}`);
    expect(resend.sent[0]!.text).toContain(`${ORIGIN}/social/crews/${CREW}`);
    expect(resend.sent[0]!.html).toContain(`${ORIGIN}/social/crews/${CREW}`);
  });

  it("still lands the in-app notice when email keys are absent, and sends nothing", async () => {
    const outcome = await deliverCrewJoinNotice(requestNotice, deps({ emailProvider: () => noopEmailProvider }));
    expect(outcome).toEqual({ inApp: true, email: "not_sent" });
    expect((await memoryNotificationsStore.list("soho_host")).unread).toBe(1);
  });

  it("never throws when the address lookup or the email provider fails", async () => {
    const failing = resendStub(500);
    await expect(deliverCrewJoinNotice(requestNotice, deps({
      emailProvider: () => failing.provider,
    }))).resolves.toEqual({ inApp: true, email: "not_sent" });
    await expect(deliverCrewJoinNotice(requestNotice, deps({
      recipientAddress: async () => { throw new Error("auth down"); },
    }))).resolves.toEqual({ inApp: true, email: "not_sent" });
    await expect(deliverCrewJoinNotice(requestNotice, deps({
      emailProvider: () => ({ send: async () => { throw new Error("boom"); } }),
    }))).resolves.toEqual({ inApp: true, email: "not_sent" });
  });

  it("does not email a recipient with no address on file", async () => {
    const resend = resendStub();
    const outcome = await deliverCrewJoinNotice(
      { ...requestNotice, recipientHandle: "no_email" },
      deps({ emailProvider: () => resend.provider }),
    );
    expect(outcome).toEqual({ inApp: true, email: "not_sent" });
    expect(resend.sent).toHaveLength(0);
  });

  it("escapes the crew title and handle in the email markup", async () => {
    const resend = resendStub();
    await deliverCrewJoinNotice(
      { ...requestNotice, crewTitle: "<b>Pints</b> & co" },
      deps({ emailProvider: () => resend.provider }),
    );
    expect(resend.sent[0]!.html).not.toContain("<b>Pints</b>");
    expect(resend.sent[0]!.html).toContain("&lt;b&gt;Pints&lt;/b&gt; &amp; co");
  });
});

describe("who each notice goes to", () => {
  const preview: SocialCrewPublicPreviewSource = {
    crewId: CREW,
    title: "Thursday in Soho",
    startsAt: "2026-11-12T19:00:00.000Z",
    hostHandle: "soho_host",
    stopVenueId: "venue-a",
    stopVenueName: "The First",
  };
  const page = {
    kind: "member",
    crewId: CREW,
    title: "Thursday in Soho",
    owner: { memberId: "host-member", handle: "soho_host" },
    members: [
      { memberId: "host-member", handle: "soho_host", role: "owner", joinedAt: "2026-11-07T10:00:00.000Z" },
      { memberId: MEMBER, handle: "new_face", role: "member", joinedAt: "2026-11-07T11:00:00.000Z" },
    ],
  } as unknown as SocialCrewPageDTO;
  const read = (dto: SocialCrewReadDTO) => async () => dto;

  it("sends a request to the host named on the public preview", async () => {
    expect(await crewJoinRequestNotice(async () => preview, { handle: "new_face" }, CREW, REQUEST)).toEqual(requestNotice);
  });

  it("sends nothing when the preview names no host", async () => {
    const noHost: SocialCrewPublicPreviewSource = { ...preview, hostHandle: "" };
    expect(await crewJoinRequestNotice(async () => noHost, { handle: "new_face" }, CREW, REQUEST)).toBeNull();
  });

  it("sends an acceptance to the member the decision created, from the host", async () => {
    expect(await crewJoinAcceptedNotice(read(page), { handle: "soho_host" }, CREW, MEMBER, REQUEST)).toEqual({
      kind: "crew_join_accepted",
      recipientHandle: "new_face",
      actorHandle: "soho_host",
      crewId: CREW,
      crewTitle: "Thursday in Soho",
      eventId: REQUEST,
    });
  });

  it("uses distinct email identities when two accepted requests reuse the same member", async () => {
    const secondRequest = "8d6b0c1e-2a7d-4c55-9a3e-1b2c3d4e5f64";
    const resend = resendStub();
    for (const requestId of [REQUEST, secondRequest]) {
      const notice = await crewJoinAcceptedNotice(read(page), { handle: "soho_host" }, CREW, MEMBER, requestId);
      expect(notice).not.toBeNull();
      await deliverCrewJoinNotice(notice!, deps({ emailProvider: () => resend.provider }));
    }

    expect(resend.sent.map((message) => ({ to: message.to, key: message.idempotencyKey }))).toEqual([
      { to: "guest@example.com", key: `crew-join:crew_join_accepted:${REQUEST}` },
      { to: "guest@example.com", key: `crew-join:crew_join_accepted:${secondRequest}` },
    ]);
    expect(resend.bodies).toHaveLength(2);
  });

  it("sends nothing when the new member is not on the page, or the read fails", async () => {
    expect(await crewJoinAcceptedNotice(read(page), { handle: "soho_host" }, CREW, "7c6b0c1e-2a7d-4c55-9a3e-1b2c3d4e5f63", REQUEST)).toBeNull();
    expect(await crewJoinAcceptedNotice(async () => { throw new Error("down"); }, { handle: "soho_host" }, CREW, MEMBER, REQUEST)).toBeNull();
    expect(await crewJoinRequestNotice(async () => { throw new Error("down"); }, { handle: "new_face" }, CREW, REQUEST)).toBeNull();
  });
});
