import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// Drop visibility & privacy (issue #29, PRD § "The Spill"). Covers:
//   • the pure model: cleanVisibility, visibilityOf, the friends direction, the
//     canViewOnPublicSurface gate;
//   • the STORE seam applying visibility server-side (memory backend);
//   • the anonymity DTO-leak audit — the real handle must never serialize;
//   • default-public safety for old rows / demo seeds.
//
// FORCE the memory path: clear Supabase env so the store + lookup use the
// in-memory backend deterministically offline (repo convention — see
// pintDropLookup.test.ts). Every assertion here runs without a live project.
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    isSupabaseConfigured: () => false,
    requiresSupabaseStore: () => false,
  };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  return {
    ...actual,
    callerUserId: vi.fn().mockResolvedValue(null),
  };
});

afterAll(() => {
  vi.unstubAllEnvs();
});

import {
  ANON_HANDLE_LABEL,
  __resetPintDrops,
  addPintDrop,
  canViewOnPublicSurface,
  qualifiesForFriends,
  type PintDrop,
  type ViewerContext,
} from "@/lib/pintDrops";
import { memoryPintDropStore } from "@/lib/pintDropsStore";
import { getPintDropById } from "@/lib/pintDropLookup";
import { GET as getPintDrops } from "@/app/api/pint-drops/route";
import { callerUserId } from "@/lib/authServer";
import { resolveViewerContextFromRequest } from "@/lib/pintDropViewer";
import { followStore, __resetMemoryFollows } from "@/lib/followStore";
import {
  __resetMemoryProfiles,
  memoryProfileStore,
} from "@/lib/profileStore";

beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  vi.stubEnv("NODE_ENV", "test");
  vi.mocked(callerUserId).mockReset();
  vi.mocked(callerUserId).mockResolvedValue(null);
  __resetMemoryProfiles();
  __resetMemoryFollows();
});

// A base drop for gate/DTO tests — override per case.
function makeDrop(overrides: Partial<PintDrop> = {}): PintDrop {
  return {
    id: "d1",
    venueId: "the-crown",
    handle: "author_ale",
    drink: "Guinness",
    priceGbp: 5.2,
    passedDownNote: "",
    era: "",
    provenance: "contributor",
    status: "visible",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

const author: ViewerContext = { handle: "author_ale" };
const oneWayFollower: ViewerContext = {
  handle: "mate_bob",
  followingHandles: new Set(["author_ale"]),
};
const mutual: ViewerContext = {
  handle: "mate_bob",
  followingHandles: new Set(["author_ale"]),
  mutualHandles: new Set(["author_ale"]),
};
const stranger: ViewerContext = {
  handle: "rando",
  followingHandles: new Set(["someone_else"]),
  mutualHandles: new Set(),
};
const anonViewer: ViewerContext | undefined = undefined;

// ── Model: friends direction + gate ──────────────────────────────────────────
describe("visibility gate — canViewOnPublicSurface", () => {
  it("friends: author + mutual follows only (never one-way followers)", () => {
    const d = makeDrop({ visibility: "friends" });
    // Social Launch D3: a one-way follower of the author does not qualify.
    expect(qualifiesForFriends(d, oneWayFollower)).toBe(false);
    expect(qualifiesForFriends(d, mutual)).toBe(true);
    expect(qualifiesForFriends(d, stranger)).toBe(false);
    expect(canViewOnPublicSurface(d, author)).toBe(true); // author sees own
    expect(canViewOnPublicSurface(d, oneWayFollower)).toBe(false);
    expect(canViewOnPublicSurface(d, mutual)).toBe(true);
    expect(canViewOnPublicSurface(d, stranger)).toBe(false);
    expect(canViewOnPublicSurface(d, anonViewer)).toBe(false);
  });
});

// ── Store seam: per-visibility read filtering (memory backend) ────────────────
describe("store.listVisible — server-side visibility filtering", () => {
  beforeEach(() => __resetPintDrops());

  // Seed one drop of each lane at the same venue, all by author_ale.
  function seedAllLanes() {
    addPintDrop(makeDrop({ id: "pub", visibility: "public", createdAt: "2026-01-05T00:00:00.000Z" }));
    addPintDrop(makeDrop({ id: "anon", visibility: "anonymous", createdAt: "2026-01-04T00:00:00.000Z" }));
    addPintDrop(makeDrop({ id: "fr", visibility: "friends", createdAt: "2026-01-03T00:00:00.000Z" }));
    addPintDrop(makeDrop({ id: "leg", visibility: "legacy", createdAt: "2026-01-02T00:00:00.000Z" }));
  }

  it("an anonymous viewer sees public + anonymous only (no friends, no legacy)", async () => {
    seedAllLanes();
    const dtos = await memoryPintDropStore.listVisible("the-crown");
    const ids = dtos.map((d) => d.id).filter((id) => id !== undefined);
    expect(ids).toContain("pub");
    expect(ids).toContain("anon");
    expect(ids).not.toContain("fr");
    expect(ids).not.toContain("leg");
  });

  it("a one-way follower does not see the friends drop; a mutual does (never legacy)", async () => {
    seedAllLanes();
    const oneWay = await memoryPintDropStore.listVisible("the-crown", oneWayFollower);
    expect(oneWay.map((d) => d.id)).not.toContain("fr");
    const dtos = await memoryPintDropStore.listVisible("the-crown", mutual);
    const ids = dtos.map((d) => d.id);
    expect(ids).toEqual(expect.arrayContaining(["pub", "anon", "fr"]));
    expect(ids).not.toContain("leg");
  });

  // An author-scoped read names its author in the request. An anonymous row in
  // that answer would attribute it, and its id matches the unscoped feed, so a
  // stranger's read keeps only rows whose public DTO carries the handle. The
  // author's own read (their export and their stats) still keeps the row.
  it("authorHandle never returns an anonymous drop to a stranger", async () => {
    seedAllLanes();
    for (const viewer of [undefined, oneWayFollower, mutual]) {
      const scoped = await memoryPintDropStore.listVisible("the-crown", viewer, "author_ale");
      expect(scoped.map((d) => d.id)).not.toContain("anon");
    }
    const own = await memoryPintDropStore.listVisible("the-crown", author, "author_ale");
    expect(own.map((d) => d.id)).toEqual(expect.arrayContaining(["pub", "anon", "fr"]));
    const unscoped = await memoryPintDropStore.listVisible("the-crown");
    expect(unscoped.map((d) => d.id)).toContain("anon");
  });
});

// ── Anonymity: DTO-leak audit ────────────────────────────────────────────────
describe("anonymity — the real handle NEVER leaks through a DTO", () => {
  const secret = "secretalice";

  it("listVisible never serializes an anonymous author's real handle", async () => {
    __resetPintDrops();
    addPintDrop(makeDrop({ id: "anon", handle: secret, visibility: "anonymous" }));
    const dtos = await memoryPintDropStore.listVisible("the-crown");
    const serialized = JSON.stringify(dtos);
    expect(serialized).not.toContain(secret);
    expect(serialized).toContain(ANON_HANDLE_LABEL);
  });
});

// ── Permalink gating (getPintDropById) ───────────────────────────────────────
describe("permalink — getPintDropById respects visibility", () => {
  beforeEach(() => __resetPintDrops());
  const secret = "secretalice";

  it("anonymous drop resolves with the handle withheld", async () => {
    addPintDrop(makeDrop({ id: "anon1", handle: secret, visibility: "anonymous" }));
    const drop = await getPintDropById("anon1");
    expect(drop).not.toBeNull();
    expect(drop!.handle).toBe(ANON_HANDLE_LABEL);
    expect(JSON.stringify(drop)).not.toContain(secret);
  });

  it("legacy drop: null on the permalink for everyone but the author", async () => {
    addPintDrop(makeDrop({ id: "leg1", visibility: "legacy" }));
    expect(await getPintDropById("leg1")).toBeNull();
    expect(await getPintDropById("leg1", oneWayFollower)).toBeNull();
    expect(await getPintDropById("leg1", author)).not.toBeNull();
  });
});

// ── JWT-derived viewer: spoofed ?viewer= must not unlock friends in production ─
describe("friends visibility — verified viewer only in production", () => {
  beforeEach(() => __resetPintDrops());

  it("resolveViewerContextFromRequest ignores spoofed ?viewer= in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    addPintDrop(makeDrop({ id: "fr-spoof", visibility: "friends" }));
    await followStore().follow("mate_bob", "author_ale");

    const viewer = await resolveViewerContextFromRequest(
      new Request("http://localhost/api/pint-drops"),
      "mate_bob",
    );
    expect(viewer).toBeUndefined();
    expect(await getPintDropById("fr-spoof", viewer)).toBeNull();
  });

  it("one-way follow alone does not unlock friends-only drops", async () => {
    vi.stubEnv("NODE_ENV", "production");
    addPintDrop(makeDrop({ id: "fr-one-way", visibility: "friends" }));
    await memoryProfileStore.createOwned("mate_bob", "user-bob");
    await memoryProfileStore.createOwned("author_ale", "user-author");
    await followStore().follow("mate_bob", "author_ale");

    vi.mocked(callerUserId).mockResolvedValueOnce("user-bob");

    const viewer = await resolveViewerContextFromRequest(
      new Request("http://localhost/api/pint-drops", {
        headers: { Authorization: "Bearer fake.jwt.token" },
      }),
    );
    expect(viewer?.followingHandles?.has("author_ale")).toBe(true);
    expect(viewer?.mutualHandles?.has("author_ale")).toBe(false);
    expect(await getPintDropById("fr-one-way", viewer)).toBeNull();
  });

  it("GET /api/pint-drops omits friends drops when only ?viewer= is spoofed in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    addPintDrop(makeDrop({ id: "fr-api", visibility: "friends" }));
    addPintDrop(makeDrop({ id: "pub-api", visibility: "public" }));
    await followStore().follow("mate_bob", "author_ale");

    const res = await getPintDrops(
      new Request("http://localhost/api/pint-drops?viewer=mate_bob"),
    );
    expect(res.status).toBe(200);
    const { drops } = await res.json();
    const ids = drops.map((d: { id: string }) => d.id);
    expect(ids).toContain("pub-api");
    expect(ids).not.toContain("fr-api");
  });
});
