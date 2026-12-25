import { beforeEach, describe, expect, it, vi } from "vitest";

// Published crawl-story count by author — the number the Pint Passport shows for
// a handle on /u/[handle]. Covers both the store helper and the GET ?author=
// route branch. In-memory path pinned at the @/lib/supabase seam
// (isSupabaseConfigured() === false) — NOT via a NODE_ENV stub, which Vite bakes
// at transform time (a runtime stub is a silent no-op under a production build;
// backend selection reads SUPABASE_*, never NODE_ENV). See profileOwnershipRoute /
// pintDrops for the house pattern.
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
// The ONLY thing stubbed on the ownership chain is the JWT read. Everything
// after it - resolveMessageHandle, the profile store's user-id link, the
// handle comparison - runs for real, because that chain is what decides
// whether an owner's unlisted crawls are disclosed.
const auth = vi.hoisted(() => ({
  userId: null as string | null,
  unavailable: false,
  rejected: null as "invalid" | "banned" | null,
}));
vi.mock("@/lib/authServer", () => ({
  callerUserId: async () => auth.unavailable ? null : auth.userId,
  verifyCallerAuth: async () => {
    if (auth.unavailable) return { status: "unavailable" as const };
    if (auth.rejected) return { status: auth.rejected };
    return auth.userId
      ? { status: "verified" as const, identity: { id: auth.userId, email: null, createdAt: null } }
      : { status: "absent" as const };
  },
}));
vi.mock("@/lib/venueAliases", () => ({
  resolveCanonicalVenueId: async (id: string) =>
    id === "legacy-a"
      ? "venue-a"
      : id === "legacy-bar"
        ? "bar-a"
        : id,
}));
vi.mock("@/lib/venueIndex", () => ({
  lookupCanonicalVenue: async (id: string) => {
    const canonicalId =
      id === "legacy-a" ? "venue-a" : id === "legacy-bar" ? "bar-a" : id;
    if (canonicalId === "unavailable-a") {
      return { status: "unavailable" as const, canonicalId };
    }
    const venue =
      canonicalId === "bar-a"
        ? {
            id: canonicalId,
            name: "Test Cocktail Bar",
            borough: "London",
            lat: 51.5,
            lng: -0.12,
            kind: "bar" as const,
          }
        : {
            id: canonicalId,
            name: "The Test Arms",
            borough: "London",
            lat: 51.5,
            lng: -0.12,
          };
    return { status: "found" as const, canonicalId, venue };
  },
  getVenueIndex: async () => {
    const venues = new Map([
      [
        "venue-a",
        {
          id: "venue-a",
          name: "The Test Arms",
          borough: "London",
          lat: 51.5,
          lng: -0.12,
        },
      ],
      [
        "bar-a",
        {
          id: "bar-a",
          name: "Test Cocktail Bar",
          borough: "London",
          lat: 51.5,
          lng: -0.12,
          kind: "bar",
        },
      ],
    ]);
    return venues;
  },
  resolveStoredVenue: async (id: string) =>
    id === "venue-a"
      ? {
          id,
          name: "The Test Arms",
          borough: "London",
          lat: 51.5,
          lng: -0.12,
        }
      : null,
  venueMapUrl: (id: string) => `/map?sel=${encodeURIComponent(id)}`,
}));

import { GET, POST } from "@/app/api/crawls/route";
import {
  __resetCrawlStories,
  createCrawlStory,
  listAuthoredCrawlPage,
  updateCrawlStory,
} from "@/lib/crawlStoryStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetMemoryProfiles, memoryProfileStore } from "@/lib/profileStore";

const URL_BASE = "http://localhost/api/crawls";

async function makeStory(authorHandle?: string, title = "The Loop"): Promise<string> {
  if (authorHandle) await memoryProfileStore.createOwned(authorHandle, `user-${authorHandle}`);
  const res = await createCrawlStory({
    title,
    ...(authorHandle ? { authorUserId: `user-${authorHandle}` } : {}),
    ...(authorHandle ? { authorHandle } : {}),
    stops: [{ venueId: "venue-a" }],
  });
  if (!res) throw new Error("story did not save");
  return res.slug;
}

beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  __resetCrawlStories();
  __resetPintDrops();
  __resetMemoryProfiles();
  auth.userId = null;
  auth.unavailable = false;
  auth.rejected = null;
});

// ONE query owns the public visibility rule, so the number and the rows it
// links to cannot disagree. These assertions used to sit on a second,
// independent count nothing user-facing exercised.
describe("listAuthoredCrawlPage — the public count and its rows", () => {
  it("excludes draft crawls (only public crawls count as posts)", async () => {
    const slug = await makeStory("ken", "Loop One");
    await makeStory("ken", "Loop Two");
    expect((await listAuthoredCrawlPage("ken")).total).toBe(2);
    await updateCrawlStory(slug, "ken", { visibility: "draft" }, "user-ken");
    const page = await listAuthoredCrawlPage("ken");
    expect(page.total).toBe(1);
    expect(page.crawls.length).toBe(1);
  });

  // The profile's Crawls tile links to the section this page renders, so the
  // count may never claim a crawl the listing withholds. An unlisted crawl is a
  // direct link and belongs to neither.
  it("excludes unlisted crawls from both the count and the rows", async () => {
    const slug = await makeStory("ken", "Loop One");
    await makeStory("ken", "Loop Two");
    await updateCrawlStory(slug, "ken", { visibility: "unlisted" }, "user-ken");
    const page = await listAuthoredCrawlPage("ken");
    expect(page.total).toBe(1);
    expect(page.crawls.map((crawl) => crawl.title)).toEqual(["Loop Two"]);
  });
});

describe("GET /api/crawls?author=", () => {
  // An unlisted crawl is a direct-link crawl, so how many of them somebody has
  // is theirs to know. An anonymous caller asking for the owner scope is simply
  // not answered — no field, no error.
  it("never hands the owner-scoped count to an anonymous caller", async () => {
    const slug = await makeStory("ken", "Only Loop");
    await updateCrawlStory(slug, "ken", { visibility: "unlisted" }, "user-ken");

    const res = await GET(new Request(`${URL_BASE}?author=ken&scope=own`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ownCount).toBeUndefined();
    expect(body.unlisted).toBeUndefined();
    expect(body.unlistedTotal).toBeUndefined();
    expect(body.count).toBe(0);
    expect(body.crawls).toEqual([]);
  });

  // The other side of the same gate: the verified owner IS answered, and what
  // they get back is the unlisted crawl itself, not only a number. Without
  // this, the whole branch could stop firing and the owner's passport would
  // quietly fall back to the public count with nothing failing.
  it("hands the verified owner the unlisted crawls the public lane withholds", async () => {
    const unlisted = await makeStory("ken", "Direct Link Only");
    await makeStory("ken", "Listed");
    await updateCrawlStory(unlisted, "ken", { visibility: "unlisted" }, "user-ken");
    await memoryProfileStore.createOwned("ken", "user-ken");
    auth.userId = "user-ken";

    const body = (await (
      await GET(new Request(`${URL_BASE}?author=ken&scope=own`))
    ).json()) as {
      ownCount: number;
      count: number;
      crawls: unknown[];
      unlisted: Array<{ slug: string; title: string }>;
      unlistedTotal: number;
    };

    expect(body.ownCount).toBe(2);
    expect(body.count).toBe(1);
    expect(body.crawls).toHaveLength(1);
    // The number opens something: the row behind the difference travels with it.
    expect(body.unlistedTotal).toBe(1);
    expect(body.unlisted.map((crawl) => crawl.title)).toEqual(["Direct Link Only"]);
    expect(body.ownCount).toBe(body.count + body.unlistedTotal);
  });

  it("refuses the owner scope to a signed-in stranger", async () => {
    const unlisted = await makeStory("ken", "Direct Link Only");
    await updateCrawlStory(unlisted, "ken", { visibility: "unlisted" }, "user-ken");
    await memoryProfileStore.createOwned("ken", "user-ken");
    await memoryProfileStore.createOwned("pat", "user-pat");
    auth.userId = "user-pat";

    const body = (await (
      await GET(new Request(`${URL_BASE}?author=ken&scope=own`))
    ).json()) as Record<string, unknown>;

    expect(body.ownCount).toBeUndefined();
    expect(body.unlisted).toBeUndefined();
  });
});

describe("POST /api/crawls", () => {
  it.each(
    (["invalid", "banned"] as const).flatMap((status) =>
      [{}, { authorHandle: "ken" }, { handle: "ken" }].map((author) => ({ status, author })),
    ),
  )("refuses rejected authentication without consuming the retry key: %j", async ({ status, author }) => {
    await memoryProfileStore.createOwned("ken", "user-ken");
    const save = () => POST(new Request(URL_BASE, {
      method: "POST",
      headers: {
        authorization: "Bearer test-token",
        "idempotency-key": "26700000-0000-4000-8000-000000000035",
      },
      body: JSON.stringify({ title: "My crawl", ...author, stops: [{ venueId: "venue-a" }] }),
    }));

    auth.rejected = status;
    const refused = await save();
    expect(refused.status).toBe(status === "banned" ? 403 : 401);
    expect(await refused.json()).toMatchObject({
      code: status === "banned" ? "ACCOUNT_BANNED" : "UNAUTHENTICATED",
      retryable: false,
    });

    auth.rejected = null;
    auth.userId = "user-ken";
    const saved = await save();
    expect(saved.status).toBe(201);
    const { slug } = await saved.json();
    const retry = await save();
    expect(retry.status).toBe(201);
    expect(await retry.json()).toEqual({ slug });
    expect((await listAuthoredCrawlPage("ken")).crawls.map((row) => row.slug)).toEqual([slug]);
  });

  it.each([
    { claimed: false, asserted: false },
    { claimed: false, asserted: true },
    { claimed: true, asserted: false },
    { claimed: true, asserted: true },
  ])("refuses an auth outage and saves the same request after recovery: %j", async ({ claimed, asserted }) => {
    auth.userId = "user-ken";
    if (claimed) await memoryProfileStore.createOwned("ken", "user-ken");
    const save = () => POST(new Request(URL_BASE, {
      method: "POST",
      headers: {
        authorization: "Bearer test-token",
        "idempotency-key": "26700000-0000-4000-8000-000000000034",
      },
      body: JSON.stringify({
        title: "Save through an auth outage",
        ...(asserted ? { authorHandle: "ken" } : {}),
        stops: [{ venueId: "venue-a" }],
      }),
    }));

    auth.unavailable = true;
    const refused = await save();
    expect(refused.status).toBe(503);
    expect(refused.headers.get("cache-control")).toBe("no-store");
    expect(await refused.json()).toMatchObject({ code: "AUTH_UNAVAILABLE", retryable: true });

    auth.unavailable = false;
    const saved = await save();
    expect(saved.status).toBe(201);
    const { slug } = await saved.json();
    const retry = await save();
    expect(retry.status).toBe(201);
    expect(await retry.json()).toEqual({ slug });
    if (claimed || asserted) {
      expect((await listAuthoredCrawlPage("ken")).crawls.map((row) => row.slug)).toEqual([slug]);
    }
  });

  function post(stops: Array<{ venueId: string }>): Promise<Response> {
    return POST(
      new Request(URL_BASE, {
        method: "POST",
        body: JSON.stringify({ title: "Test crawl", stops }),
      }),
    );
  }

  it("canonicalizes a legacy pub alias before validation and persistence", async () => {
    const saved = await post([{ venueId: "legacy-a" }]);
    expect(saved.status).toBe(201);
    const { slug } = await saved.json();
    const fetched = await GET(
      new Request(`${URL_BASE}?slug=${encodeURIComponent(slug)}`),
    );
    const { story } = await fetched.json();
    expect(story.stops[0].venueId).toBe("venue-a");
    expect(story.stops[0].venueName).toBe("The Test Arms");
  });
});
