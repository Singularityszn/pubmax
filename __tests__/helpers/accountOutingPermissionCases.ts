import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import * as deployment from "@/lib/deploymentEnv";
import * as email from "@/lib/emailProvider";
import { randomUUID } from "node:crypto";
import { londonDateTimeInputFromIso } from "@/lib/planIntake";
import type { OutingView } from "@/lib/hostedOutings.server";

type Boundaries = {
  actors: { ALICE: string; BOB: string; CAROL: string; BEARER_ALICE: string; BEARER_BOB: string; BEARER_CAROL: string; BEARER_DAVE: string };
  truth(statement: string): string;
  attemptAsRole(role: "anon" | "authenticated", sub: string | null, statement: string): { ok: boolean };
  request(path: string, options?: { bearer?: string; body?: Record<string, unknown> }): Request;
};

export function accountOutingPermissionCases({ actors, request, truth, attemptAsRole }: Boundaries) {
  describe("account outings", () => {
    it("splits a voluntary pot, counts only current host confirmations and keeps entry free", async () => {
      vi.stubEnv("PUBMAX_HOSTED_OUTINGS", "1");
      const { POST } = await import("@/app/api/vibes/nights/route");
      const { BEARER_ALICE: host, BEARER_BOB: bob, BEARER_CAROL: carol, BEARER_DAVE: dave } = actors;
      const post = (bearer: string | undefined, body: Record<string, unknown>) =>
        POST(request("/api/vibes/nights", { bearer, body }));
      try {
        const created = await post(host, { kind: "create", nonce: randomUUID(), fields: {
          title: "Walk", organiser: "Club", visibility: "private", format: "walk", capacity: 4, weeks: 1,
          hideGuests: true, start: londonDateTimeInputFromIso(new Date(Date.now() + 2400000).toISOString()),
          finish: "", fallback: "", after: "", meetingPoint: "Gate", question: "", targetPence: 501,
        } });
        expect(created.status).toBe(200);
        const { id, invitation } = await created.json() as OutingView;
        const run = (who: string | undefined, action: Record<string, unknown>) =>
          post(who, { kind: "event", id, invitation, action });
        const read = async (who: string) => (await run(who, { type: "read" })).json() as Promise<OutingView>;
        const pot = async (who: string) => (await read(who)).activities!.member!.voluntary!;
        const act = (who: string | undefined, input: Record<string, unknown>) => run(who, { type: "activity", input });
        const report = { type: "reportPayment", amountPence: 251 };
        expect((await act(undefined, report)).status).toBe(401);
        expect((await act(host, report)).ok).toBe(false);
        for (const who of [bob, carol, dave]) {
          await run(who, { type: "register", names: [who === bob ? "Bob" : "Guest"], standby: false });
          expect((await act(who, report)).ok).toBe(false);
          const party = (await read(host)).roster!.parties.find(p => p.status === "pending")!;
          expect((await run(host, { type: "approve", id: party.id })).ok).toBe(true);
        }
        const code = (await read(dave)).me!.codes[0];
        expect(code).toBeTruthy();
        for (const who of [carol, bob]) expect((await act(who, { type: "volunteer" })).ok).toBe(true);
        expect((await pot(bob)).suggestion).toBe(251);
        expect((await pot(carol)).suggestion).toBe(250);
        expect((await act(bob, report)).ok).toBe(true);
        const pending = async () => (await read(host)).activities!.host!.payments[0]!;
        const stale = { type: "confirmPayment", id: (await pending()).id, amountPence: 251 };
        expect((await act(carol, stale)).ok).toBe(false);
        expect((await act(dave, { type: "withdrawContribution", id: stale.id })).ok).toBe(false);
        expect((await read(carol)).activities!.host).toBeNull();
        expect((await pot(carol)).totals?.remainingPence).toBe(501);
        expect((await act(bob, { type: "withdrawContribution", id: stale.id })).ok).toBe(true);
        expect(await pending()).toBeUndefined();
        expect((await act(bob, report)).ok).toBe(true);
        expect((await act(host, stale)).ok).toBe(false);
        expect((await act(bob, { type: "withdrawContribution", id: stale.id })).ok).toBe(false);
        const confirm = { ...stale, id: (await pending()).id };
        expect((await act(host, { ...confirm, amountPence: 250 })).ok).toBe(false);
        for (const attempt of [1, 2]) {
          expect((await act(host, confirm)).ok, "confirmation " + attempt).toBe(true);
          expect((await pot(bob)).totals).toEqual({ confirmedPence: 251, remainingPence: 250, excessPence: 0 });
        }
        expect((await act(bob, { type: "withdrawContribution", id: confirm.id })).ok).toBe(false);
        expect((await act(carol, { ...report, amountPence: 250 })).ok).toBe(true);
        expect((await act(host, { ...confirm, id: (await pending()).id, amountPence: 250 })).ok).toBe(true);
        expect((await pot(host)).totals).toEqual({ confirmedPence: 501, remainingPence: 0, excessPence: 0 });
        expect((await read(dave)).me?.codes).toEqual([code]);
        expect((await run(bob, { type: "forget" })).ok).toBe(true);
        expect((await pot(host)).totals?.confirmedPence).toBe(501);
        for (const type of ["cancel", "forget"]) await run(host, { type });
      } finally { vi.unstubAllEnvs(); }
    });

    it("keeps album photos private until the contributor and host both agree", async () => {
      vi.stubEnv("PUBMAX_HOSTED_OUTINGS", "1");
      const { POST } = await import("@/app/api/vibes/nights/route");
      const { BEARER_ALICE: owner, BEARER_BOB: guest, BEARER_CAROL: visitor } = actors;
      const objects = new Map<string, Blob>();
      const database = globalThis.fetch;
      let failRemoval = false;
      let onDownload: (() => Promise<void>) | undefined;
      globalThis.fetch = async (input, init) => {
        const { pathname } = new URL(input instanceof Request ? input.url : String(input));
        if (!pathname.startsWith("/storage/v1/object/")) return database(input, init);
        const key = pathname.split("/pint-drops/")[1]!;
        if (init?.method === "POST" && init.body instanceof FormData) {
          objects.set(key, init.body.get("") as Blob);
          return Response.json({ Key: key });
        }
        if (init?.method === "DELETE") {
          if (failRemoval) return new Response(null, { status: 400 });
          for (const path of JSON.parse(String(init.body)).prefixes) objects.delete(path);
          return Response.json([]);
        }
        const duringRead = onDownload;
        onDownload = undefined;
        await duringRead?.();
        const bytes = objects.get(key);
        return bytes ? new Response(bytes) : new Response(null, { status: 404 });
      };
      const post = (bearer: string, body: Record<string, unknown>) => POST(request("/api/vibes/nights", { bearer, body }));
      try {
        const created = await post(owner, { kind: "create", nonce: randomUUID(), fields: {
          title: "Private album", organiser: "Friends", visibility: "private", format: "walk", capacity: 4, weeks: 1,
          hideGuests: true, start: londonDateTimeInputFromIso(new Date(Date.now() + 3600000).toISOString()),
          finish: "", fallback: "", after: "", meetingPoint: "Private", question: "", targetPence: 0,
        } });
        const { id, invitation } = await created.json() as OutingView;
        const run = (who: string, action: Record<string, unknown>, key = invitation) =>
          post(who, { kind: "event", id, invitation: key, action });
        const act = (who: string, input: Record<string, unknown>) => run(who, { type: "activity", input });
        const enable = { type: "album", enabled: true };
        expect((await run(owner, { type: "read", data: "x".repeat(16384) })).status).toBe(413);
        expect((await act(guest, enable)).status).toBe(404);
        expect((await act(owner, enable)).status).toBe(200);
        expect(await (await run(owner, { type: "read" })).json()).toMatchObject({ activities: { albumEnabled: true } });
        const bytes = await sharp({ create: { width: 800, height: 400, channels: 3, background: "red" } })
          .withMetadata().png({ compressionLevel: 0 }).toBuffer();
        const upload = { type: "photo", image: "data:image/png;base64," + bytes.toString("base64"), audience: "private" };
        const read = async (who: string, key = invitation) => {
          const res = await run(who, { type: "read" }, key);
          expect(res.status).toBe(200);
          expect(res.headers.get("cache-control")).toContain("no-store");
          return (await res.json() as OutingView).activities!.photos;
        };
        await run(guest, { type: "register", names: ["Guest"], standby: false });
        expect((await act(guest, upload)).status).toBe(404);
        const roster = (await (await run(owner, { type: "read" })).json() as OutingView).roster!;
        await run(owner, { type: "approve", id: roster.parties.find(p => !p.owner)!.id });
        expect((await act(guest, { ...upload, image: "data:image/png;base64,YWJj" })).status).toBe(400);
        expect((await act(guest, { type: "photo", jpeg: "data:image/jpeg;base64,YWJj", share: true })).ok).toBe(false);
        expect(objects.size).toBe(0);
        expect((await act(guest, upload)).status).toBe(200);
        const [photo] = await read(guest, "");
        expect(photo).toMatchObject({ remove: true, unshare: true, publish: false });
        expect(objects.size).toBe(1);
        const jpeg = Buffer.from(photo!.jpeg.split(",")[1]!, "base64");
        const metadata = await sharp(jpeg).metadata();
        expect(metadata).toMatchObject({ format: "jpeg", width: 640, height: 320 });
        expect(metadata.exif).toBeUndefined();
        expect(truth("select count(*) from pubmax_private.outing_guests where payload::text like '%base64%'")).toBe("0");
        expect(await read(visitor)).toEqual([]);
        const publish = { type: "publish", id: photo!.id };
        expect((await act(guest, publish)).ok).toBe(false);
        expect((await act(visitor, { type: "removePhoto", id: photo!.id })).ok).toBe(false);
        expect((await act(owner, publish)).ok).toBe(true);
        expect((await run(visitor, { type: "read" }, randomUUID())).status).toBe(404);
        expect(await read(visitor)).toEqual([{ ...photo, published: true, remove: false, unshare: false }]);
        onDownload = async () => {
          expect((await act(guest, { type: "unshare", id: photo!.id })).ok).toBe(true);
        };
        const interrupted = await run(visitor, { type: "read" });
        expect(interrupted.status).toBe(409);
        expect(await interrupted.text()).not.toContain("base64");
        expect(await read(visitor)).toEqual([]);
        expect((await act(owner, publish)).ok).toBe(false);
        expect(await read(owner)).toHaveLength(1);
        expect((await act(guest, { type: "removePhoto", id: photo!.id })).ok).toBe(true);
        expect(objects.size).toBe(0);
        expect((await act(guest, { ...upload, audience: "group" })).ok).toBe(true);
        const [privatePhoto] = await read(owner);
        expect((await act(owner, { ...publish, id: privatePhoto!.id })).ok).toBe(false);
        failRemoval = true;
        expect((await run(guest, { type: "withdraw" })).ok).toBe(true);
        expect(await read(owner)).toEqual([]);
        expect(objects.size).toBe(1);
        failRemoval = false;
        const { purgeExpiredOutings } = await import("@/lib/accountOutings.server");
        await purgeExpiredOutings();
        expect(objects.size).toBe(0);
        expect((await act(owner, upload)).ok).toBe(true);
        expect((await act(owner, { type: "album", enabled: false })).ok).toBe(true);
        expect(objects.size).toBe(0);
        await run(owner, { type: "cancel" });
        await run(owner, { type: "forget" });
      } finally {
        globalThis.fetch = database;
        vi.unstubAllEnvs();
      }
    });
    it("only lets the current owner confirm and export a separate subscriber list", async () => {
      vi.stubEnv("PUBMAX_HOSTED_OUTINGS", "1");
      const { POST } = await import("@/app/api/vibes/nights/route");
      const { BEARER_ALICE: alice, BEARER_BOB: bob } = actors;
      const post = (bearer: string | undefined, body: Record<string, unknown>) =>
        POST(request("/api/vibes/nights", { bearer, body }));
      try {
        const { id } = await (await post(alice, { kind: "create", nonce: randomUUID(), fields: {
          title: "Club walk", organiser: "London", visibility: "public", format: "walk", capacity: 4, weeks: 1,
          hideGuests: true, start: londonDateTimeInputFromIso(new Date(Date.now() + 3600000).toISOString()),
          finish: "", fallback: "", after: "", meetingPoint: "Gate", question: "", targetPence: 0,
        } })).json() as OutingView;
        const audience = (user: string | undefined, action: Record<string, unknown>) =>
          post(user, { kind: "audience", id, action });
        const read = { type: "export" };
        const row = { address: "sample@example.org", name: "=1+2", permission: "subscribed", source: "Club form" };
        const other = { ...row, address: "prior@example.org" };
        const rows = [row, row, { ...other, permission: "withdrawn" }, other];
        expect((await audience(undefined, read)).status).toBe(401);
        const response = await audience(alice, { type: "preview", rows });
        expect(response.status).toBe(200);
        const preview = await response.json();
        expect(preview.count).toBe(1);
        expect((await (await audience(alice, read)).json()).count).toBe(0);
        const commit = { type: "import", rows, token: preview.token };
        expect((await audience(bob, commit)).status).toBe(404);
        expect((await audience(alice, { ...commit, rows: [row] })).status).toBe(409);
        const results = await Promise.all([audience(alice, commit), audience(alice, commit)]);
        expect(results.map(r => r.status).sort()).toEqual([200, 409]);
        const again = await (await audience(alice, { type: "preview", rows: [other] })).json();
        expect(again.count).toBe(1);
        expect((await audience(alice, { type: "import", rows: [other], token: again.token })).ok).toBe(true);
        const download = await audience(alice, read);
        expect(download.headers.get("cache-control")).toContain("no-store");
        expect((await download.json()).csv).toBe("email,name\r\n\"sample@example.org\",\"'=1+2\"\r\n");
        const act = (user: string, action: Record<string, unknown>) =>
          post(user, { kind: "event", id, invitation: "", action });
        await act(bob, { type: "register", names: ["Guest"], standby: false });
        const host = await (await act(alice, { type: "read" })).json() as OutingView;
        expect(JSON.stringify(host)).not.toContain("sample@example.org");
        const member = host.roster!.parties.find(p => !p.owner)!.id;
        await act(alice, { type: "approve", id: member });
        for (const enabled of [true, false]) {
          expect((await act(alice, { type: "cohost", id: member, enabled })).ok).toBe(true);
          const denied = await audience(bob, read);
          expect(denied.status).toBe(404);
          expect(await denied.text()).not.toContain("sample@example.org");
        }
        await act(alice, { type: "cancel" });
        expect((await audience(alice, read)).status).toBe(404);
        await act(alice, { type: "forget" });
        for (const role of ["anon", "authenticated"] as const) {
          const sub = role === "anon" ? null : actors.ALICE;
          expect(attemptAsRole(role, sub, "select * from pubmax_private.organiser_subscribers").ok).toBe(false);
          expect(attemptAsRole(role, sub, "select public.organiser_audience('export', null, '{}')").ok).toBe(false);
        }
      } finally { vi.unstubAllEnvs(); }
    });
    it("binds a newsletter to a preview and rechecks opt-outs before each provider call", async () => {
      vi.stubEnv("PUBMAX_HOSTED_OUTINGS", "1");
      vi.stubEnv("RESEND_API_KEY", "");
      vi.stubEnv("PUBMAX_NEWSLETTER_OWNERS", "");
      const { POST } = await import("@/app/api/vibes/nights/route");
      const messages: email.EmailMessage[] = [];
      const production = vi.spyOn(deployment, "isDeployedProduction");
      const fake = vi.spyOn(email, "selectEmailProvider").mockReturnValue(email.noopEmailProvider);
      const { BEARER_CAROL: carol, CAROL } = actors;
      const route = "/api/vibes/nights";
      const post = (body: Record<string, unknown>) => POST(request(route, { bearer: carol, body }));
      const unsubscribe = (token: string) => POST(request(route + "?unsubscribe=1", { body: { token } }));
      try {
        const { id } = await (await post({ kind: "create", nonce: randomUUID(), fields: {
          title: "Book club", organiser: "Book club", visibility: "public", format: "walk", capacity: 4, weeks: 1,
          hideGuests: true, start: londonDateTimeInputFromIso(new Date(Date.now() + 3600000).toISOString()),
          finish: "", fallback: "", after: "", meetingPoint: "Gate", question: "", targetPence: 0,
        } })).json() as OutingView;
        const audience = (action: Record<string, unknown>) => post({ kind: "audience", id, action });
        const rows = ["a", "b", "c", "d", "e", "f", "g"].map(name => ({ address: name + "@example.org", name, source: "Form", permission: "subscribed" }));
        const preview = await (await audience({ type: "preview", rows })).json();
        expect((await audience({ type: "import", rows, token: preview.token })).ok).toBe(true);
        const draft = "<script>April</script>";
        const review = async () => (await audience({ type: "previewSend", draft })).json();
        const disabled = await review();
        expect(disabled.enabled).toBe(false);
        expect((await audience({ type: "send", draft, token: disabled.token })).ok).toBe(false);
        vi.stubEnv("PUBMAX_NEWSLETTER_OWNERS", CAROL);
        production.mockReturnValue(true);
        const second = truth("select opt_out from pubmax_private.organiser_subscribers where address='b@example.org'");
        fake.mockReturnValue({ async send(batch) {
          expect(batch).toHaveLength(1);
          messages.push(...batch);
          if (messages.length === 1) expect((await unsubscribe(second)).ok).toBe(true);
          return [{ to: batch[0]!.to, status: messages.length === 1 ? "sent" : "invalid" }];
        } });
        const outdated = await review();
        const removed = truth("select opt_out from pubmax_private.organiser_subscribers where address='g@example.org'");
        expect((await unsubscribe(removed)).ok).toBe(true);
        expect((await audience({ type: "send", draft, token: outdated.token })).status).toBe(409);
        expect(messages).toHaveLength(0);
        const checked = await review();
        expect(checked).toMatchObject({ enabled: true, count: 6 });
        const send = { type: "send", draft, token: checked.token };
        expect((await audience({ ...send, draft: "Changed" })).status).toBe(409);
        const response = await (await audience(send)).json();
        expect(response).toMatchObject({ sent: 1, failed: 3, skipped: 1, next: expect.any(String) });
        expect(JSON.stringify(response)).not.toMatch(/example.org|recipient|opt_out/);
        expect((await audience(send)).status).toBe(409);
        const last = { ...send, token: response.next };
        expect(await (await audience(last)).json()).toMatchObject({ sent: 0, failed: 1, next: null });
        expect((await audience(last)).status).toBe(409);
        expect((await review()).limited).toBe(true);
        expect(messages.map(m => m.to)).toEqual(["a", "c", "d", "e", "f"].map(name => name + "@example.org"));
        expect(messages[0]!.html).toContain("&lt;script&gt;");
        expect(messages[0]!.idempotencyKey).not.toContain("example.org");
        const optOut = messages[0]!.text.split("#").at(-1)!;
        vi.stubEnv("PUBMAX_HOSTED_OUTINGS", "0");
        expect((await unsubscribe(optOut)).ok).toBe(true);
        expect((await unsubscribe(optOut)).ok).toBe(true);
        vi.stubEnv("PUBMAX_HOSTED_OUTINGS", "1");
        expect((await (await audience({ type: "preview", rows })).json()).count).toBe(0);
        expect(truth("select count(*) from pubmax_private.organiser_subscribers where owner_id='" + CAROL + "' and address is not null")).toBe("0");
        for (const type of ["cancel", "forget"]) await post({ kind: "event", id, invitation: "", action: { type } });
      } finally { fake.mockRestore(); production.mockRestore(); vi.unstubAllEnvs(); }
    });
    it("checks live blocks before offering a group and shares only consenting organisers' public dates", async () => {
      vi.stubEnv("PUBMAX_HOSTED_OUTINGS", "1");
      const { POST } = await import("@/app/api/vibes/nights/route");
      const { BEARER_ALICE: alice, BEARER_BOB: bob, BEARER_CAROL: carol } = actors;
      const post = (bearer: string | undefined, body: Record<string, unknown>) =>
        POST(request("/api/vibes/nights", { bearer, body }));
      const create = async (user: string, title: string, visibility = "public") =>
        (await post(user, { kind: "create", nonce: randomUUID(), fields: {
          title, organiser: title, visibility, format: "walk", capacity: 5, weeks: 1, hideGuests: true,
          start: londonDateTimeInputFromIso(new Date(Date.now() + 3600000).toISOString()),
          finish: "", fallback: "", after: "", meetingPoint: "Hidden gate", question: "", targetPence: 0,
        } })).json() as Promise<OutingView>;
      try {
        const { id, club } = await create(alice, "Club");
        const act = (who: string, action: Record<string, unknown>) =>
          post(who, { kind: "event", id, invitation: "", action });
        const host = async () => (await act(alice, { type: "read" })).json() as Promise<OutingView>;
        for (const user of [carol, bob]) {
          await act(user, { type: "register", names: [user === carol ? "C" : "B"], standby: false });
          const party = (await host()).roster!.parties.find(p => p.status === "pending")!;
          await act(alice, { type: "approve", id: party.id });
        }
        for (const user of [alice, carol]) await act(user, { type: "activity", input: { type: "optIn",
          interests: [], excluded: [], accessibilityRequired: false, weatherShelterRequired: false, zeroProof: false } });
        expect((await host()).activities?.host?.candidates).toEqual([]);
        const candidates = (await host()).roster!.parties.filter(p => p.owner || p.names?.includes("C")).map(p => p.id);
        expect(candidates).toHaveLength(2);
        expect((await act(alice, { type: "activity", input: { type: "offer", candidates } })).ok).toBe(false);
        const guest = (await host()).roster!.parties.find(p => p.names?.includes("B"))!;
        const grant = { kind: "publisher", club, id, member: guest.id };
        expect((await post(carol, grant)).ok).toBe(false);
        expect((await post(alice, grant)).ok).toBe(true);
        const second = await create(bob, "Guest walk");
        const hidden = await create(bob, "Hidden walk", "private");
        const page = async () => (await post(undefined, { kind: "home", club })).json();
        expect((await page()).publicDates).toHaveLength(1);
        const { publishers } = await (await post(alice, { kind: "home", club })).json();
        expect((await post(bob, { kind: "publish", club, enabled: true })).ok).toBe(true);
        const result = await page();
        expect(result.publicDates).toHaveLength(2);
        expect(JSON.stringify(result)).not.toMatch(/Hidden|member|publishers|subscriptionId/);
        expect((await post(alice, { kind: "revokePublisher", club, publisher: publishers[0].id })).ok).toBe(true);
        expect((await post(bob, { kind: "publish", club, enabled: true })).ok).toBe(false);
        expect((await page()).publicDates).toHaveLength(1);
        expect((await post(alice, grant)).ok).toBe(true);
        expect((await post(bob, { kind: "publish", club, enabled: true })).ok).toBe(true);
        expect((await act(bob, { type: "withdraw" })).ok).toBe(true);
        expect((await page()).publicDates).toHaveLength(1);
        expect((await post(bob, { kind: "publish", club, enabled: true })).ok).toBe(false);
        for (const eventId of [id, second.id, hidden.id]) {
          for (const type of ["cancel", "forget"]) {
            expect((await post(eventId === id ? alice : bob, {
              kind: "event", id: eventId, invitation: "", action: { type },
            })).ok).toBe(true);
          }
        }
      } finally { vi.unstubAllEnvs(); }
    });
    it("counts returning leads on the first scan and never shows the host's totals to a guest", async () => {
      vi.stubEnv("PUBMAX_HOSTED_OUTINGS", "1");
      const { POST } = await import("@/app/api/vibes/nights/route");
      const { BEARER_ALICE: host, BEARER_BOB: guest, BEARER_CAROL: other } = actors;
      const post = (bearer: string, body: Record<string, unknown>) => POST(request("/api/vibes/nights", { bearer, body }));
      const now = Date.now();
      const clock = vi.spyOn(Date, "now");
      const dates: string[] = [];
      try {
        for (const week of [0, 1]) {
          clock.mockReturnValue(now + week * 7 * 86400000);
          const creation = await post(host, { kind: "create", nonce: randomUUID(), fields: {
            title: "Sunday walk", organiser: "Walking club", visibility: "public", format: "walk", capacity: 4, weeks: 1,
            hideGuests: true, start: londonDateTimeInputFromIso(new Date(Date.now() + 2400000).toISOString()),
            finish: "", fallback: "", after: "", meetingPoint: "Private", question: "", targetPence: 0,
          } });
          const { id, date, activities } = await creation.json() as OutingView;
          dates.push(id);
          expect(activities?.albumEnabled).toBe(false);
          const run = async (user: string, action: Record<string, unknown>) =>
            (await post(user, { kind: "event", id, invitation: "", action })).json() as Promise<OutingView>;
          if (week === 0) expect((await run(host, { type: "activity", input: { type: "album", enabled: true } }))
            .activities?.albumEnabled).toBe(true);
          const join = { type: "register", names: ["Pat"], standby: false, source: "link" };
          await run(guest, join);
          await run(guest, { ...join, source: "page" });
          const party = (await run(host, { type: "read" })).roster!.parties.find(p => !p.owner)!;
          await run(host, { type: "approve", id: party.id });
          await run(other, { ...join, source: "page" });
          await run(other, { type: "withdraw" });
          const code = (await run(guest, { type: "read" })).me!.codes[0];
          const scan = { type: "scan", code, start: date.start };
          const first = await run(host, scan);
          expect(first.result).toBe("attended");
          expect(first.roster!.returning).toBe(week);
          expect(first.roster!.sources).toEqual([
            { source: "link", replies: 1, confirmed: 1, arrivals: 1, returning: week },
            { source: "page", replies: 0, confirmed: 0, arrivals: 0, returning: 0 },
            { source: "embed", replies: 0, confirmed: 0, arrivals: 0, returning: 0 },
          ]);
          expect((await run(host, scan)).roster!.totals.arrived).toBe(1);
          expect((await run(other, { type: "read" })).roster).toBeNull();
        }
      } finally {
        clock.mockRestore();
        vi.unstubAllEnvs();
        // The two visits share actors with later cases. Remove the fixtures even if the HTTP session expired.
        for (const id of dates) truth(`delete from pubmax_private.outing_dates where id='${id}'`);
      }
    });
    it("keeps a private party on one account, serialises the last seats and revokes door access", async () => {
      vi.stubEnv("PUBMAX_HOSTED_OUTINGS", "1");
      const { POST } = await import("@/app/api/vibes/nights/route");
      const post = (bearer: string | undefined, body: Record<string, unknown>) =>
        POST(request("/api/vibes/nights", { bearer, body }));
      const { BEARER_ALICE: alice, BEARER_BOB: bob, BEARER_CAROL: carol } = actors;
      const create = {
        kind: "create", nonce: randomUUID(), fields: {
          title: "Club walk", organiser: "London", visibility: "private", format: "walk", capacity: 4, weeks: 1,
          hideGuests: true, start: londonDateTimeInputFromIso(new Date(Date.now() + 2_400_000).toISOString()),
          finish: "", fallback: "", after: "", meetingPoint: "Private meeting point", question: "", targetPence: 0,
        },
      };
      try {
        expect((await post(undefined, create)).status).toBe(401);
        const created = await post(alice, create);
        expect(created.status).toBe(200);
        expect(created.headers.get("set-cookie")).toBeNull();
        const { id, invitation } = await created.json() as OutingView;
        expect((await (await post(alice, create)).json()).id).toBe(id);
        const run = (user: string, action: Record<string, unknown>, key = invitation) =>
          post(user, { kind: "event", id, invitation: key, action });
        const read = async (user: string) => (await run(user, { type: "read" }, "")).json() as Promise<OutingView>;
        expect((await run(carol, { type: "read" }, "")).status).toBe(404);
        for (const user of [bob, carol]) {
          const r = await run(user, { type: "register", names: ["Guest", "Two", "Three"], standby: true });
          expect(await r.json()).toMatchObject({ me: { status: "pending" }, roster: null, details: null });
        }
        const before = (await read(alice)).roster!;
        expect(JSON.stringify(before)).not.toContain(actors.BOB);
        const pending = before.parties.filter(p => p.status === "pending");
        expect(pending).toHaveLength(2);
        const approvals = await Promise.all(pending.map(p => run(alice, { type: "approve", id: p.id })));
        expect(approvals.every(r => r.ok || r.status === 409)).toBe(true);
        const roster = (await read(alice)).roster!;
        expect(roster.totals.confirmed).toBe(4);
        const winner = roster.parties.find(p => !p.owner && p.status === "confirmed")!.id;
        const guest = winner === pending[0]!.id ? bob : carol;
        const other = guest === bob ? carol : bob;
        expect((await read(other)).details).toBeNull();
        expect((await run(other, { type: "staff", id: winner, enabled: true })).ok).toBe(false);
        const code = (await read(guest)).me!.codes[0];
        const scan = { type: "scan", code, start: (await read(guest)).date.start };
        expect((await run(alice, { type: "staff", id: winner, enabled: true })).ok).toBe(true);
        expect(await (await run(guest, scan)).json()).toMatchObject({ result: "attended" });
        expect(await (await run(alice, scan)).json()).toMatchObject({ result: "used" });
        await run(alice, { type: "staff", id: winner, enabled: false });
        expect((await run(guest, scan)).ok).toBe(false);
        expect(await (await run(guest, { type: "forget" })).json()).toEqual({ removed: true });
        expect((await run(guest, { type: "read" }, "")).status).toBe(404);
        expect((await read(alice)).roster!.totals.remaining).toBe(0);
        expect((await run(other, { type: "withdraw" })).ok).toBe(true);
        expect((await run(other, { type: "read" }, "")).status).toBe(404);
        expect((await (await post(other, { kind: "home" })).json()).mine).toEqual([]);
        expect((await run(other, { type: "forget" }, "")).ok).toBe(true);
        expect((await run(alice, { type: "forget" })).ok).toBe(false);
        expect((await run(alice, { type: "cancel" })).ok).toBe(true);
        expect((await run(alice, { type: "forget" })).ok).toBe(true);
        expect((await run(alice, { type: "read" })).status).toBe(404);
        for (const [role, sub] of [["anon", null], ["authenticated", actors.ALICE], ["authenticated", actors.BOB]] as const) {
          expect(attemptAsRole(role, sub, "select * from pubmax_private.outing_guests").ok).toBe(false);
          expect(attemptAsRole(role, sub, "select public.outing_store('purge')").ok).toBe(false);
        }
        expect(truth("select count(*) from pubmax_private.outing_guests where member_id='" + winner + "'")).toBe("0");
      } finally { vi.unstubAllEnvs(); }
    });
  });
}
