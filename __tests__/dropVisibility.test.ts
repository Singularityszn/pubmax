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
  DEFAULT_VISIBILITY,
  __resetPintDrops,
  addPintDrop,
  canViewOnPublicSurface,
  cleanVisibility,
  isAuthor,
  qualifiesForFriends,
  validatePintDrop,
  visibilityOf,
  type PintDrop,
  type ViewerContext,
} from "@/lib/pintDrops";
import { memoryPintDropStore, toDTO, type PersistableDrop } from "@/lib/pintDropsStore";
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

// ── Model: validation + coercion ─────────────────────────────────────────────
describe("visibility model — validation", () => {
  it("defaults to public when visibility is omitted", () => {
    const r = validatePintDrop({ venueId: "v", handle: "h", priceGbp: 4 });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.visibility).toBe("public");
    expect(DEFAULT_VISIBILITY).toBe("public");
  });

  it("accepts each of the four lanes", () => {
    for (const v of ["public", "friends", "legacy", "anonymous"] as const) {
      const r = validatePintDrop({ venueId: "v", handle: "h", priceGbp: 4, visibility: v });
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.value.visibility).toBe(v);
    }
  });

  it("collapses an off-allowlist / garbage visibility to public (never throws)", () => {
    expect(cleanVisibility("everyone")).toBe("public");
    expect(cleanVisibility(42)).toBe("public");
    expect(cleanVisibility(null)).toBe("public");
    expect(cleanVisibility(undefined)).toBe("public");
    const r = validatePintDrop({ venueId: "v", handle: "h", priceGbp: 4, visibility: "world" });
    expect(r.ok && r.value.visibility).toBe("public");
  });

  it("visibilityOf treats an old row (no field) as public", () => {
    expect(visibilityOf({ visibility: undefined })).toBe("public");
    expect(visibilityOf({ visibility: "friends" })).toBe("friends");
  });
});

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

  it("legacy: author only on public surfaces (ledger-only otherwise)", () => {
    const d = makeDrop({ visibility: "legacy" });
    expect(canViewOnPublicSurface(d, author)).toBe(true);
    expect(canViewOnPublicSurface(d, oneWayFollower)).toBe(false);
    expect(canViewOnPublicSurface(d, stranger)).toBe(false);
    expect(canViewOnPublicSurface(d, anonViewer)).toBe(false);
  });

  // The list read skips the follow lists when the rule shows every candidate without them.
  // That is only right while a list can add a drop and can never take one away.
  it("a follow list can show a drop and can never hide one", () => {
    const handles = ["author_ale", "mate_bob", "rando"];
    const lists = [undefined, new Set<string>(), new Set(["author_ale"]), new Set(["mate_bob", "rando"]), new Set(handles)];
    const drops = (["public", "anonymous", "friends", "legacy", undefined] as const).flatMap((visibility) =>
      handles.map((handle) => makeDrop({ visibility, handle })),
    );
    const hidden: string[] = [];
    let shownWithoutLists = 0;
    for (const drop of drops) {
      for (const handle of [undefined, null, "", ...handles]) {
        if (!canViewOnPublicSurface(drop, { handle })) continue;
        shownWithoutLists += 1;
        for (const mutualHandles of lists) {
          for (const followingHandles of lists) {
            if (canViewOnPublicSurface(drop, { handle, mutualHandles, followingHandles })) continue;
            hidden.push(`${drop.visibility} drop of ${drop.handle} from ${handle}: ${[...(mutualHandles ?? [])]} / ${[...(followingHandles ?? [])]}`);
          }
        }
      }
    }
    expect(shownWithoutLists).toBeGreaterThan(30);
    expect(hidden).toEqual([]);
  });

  it("isAuthor matches on normalised handles, never on a blank viewer", () => {
    expect(isAuthor({ handle: "author_ale" }, { handle: "@Author_Ale" })).toBe(true);
    expect(isAuthor({ handle: "author_ale" }, { handle: "" })).toBe(false);
    expect(isAuthor({ handle: "author_ale" }, undefined)).toBe(false);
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

  it("a viewer who has not read the follow lists reads them once, and only for a friends drop of another person", async () => {
    const lazy = (handle: string, lists: ViewerContext) => ({ handle, followLists: vi.fn(async () => lists) });
    addPintDrop(makeDrop({ id: "pub", visibility: "public" }));
    addPintDrop(makeDrop({ id: "anon", visibility: "anonymous" }));
    addPintDrop(makeDrop({ id: "leg", visibility: "legacy" }));
    const noNeed = lazy("mate_bob", mutual);
    expect((await memoryPintDropStore.listVisible("the-crown", noNeed)).map((d) => d.id)).toEqual(expect.arrayContaining(["pub", "anon"]));
    expect(noNeed.followLists).not.toHaveBeenCalled();

    addPintDrop(makeDrop({ id: "fr", visibility: "friends" }));
    const own = lazy("author_ale", author);
    expect((await memoryPintDropStore.listVisible("the-crown", own)).map((d) => d.id)).toContain("fr");
    expect(own.followLists).not.toHaveBeenCalled();

    const friend = lazy("mate_bob", mutual);
    expect((await memoryPintDropStore.listVisible("the-crown", friend)).map((d) => d.id)).toContain("fr");
    expect((await memoryPintDropStore.listVisibleAuthorHistory("author_ale", friend)).venueIds).toEqual(["the-crown"]);
    expect(friend.followLists).toHaveBeenCalledTimes(2);

    // A one-way follower, and a mutual follower whose follow read failed, get the handle-only answer.
    for (const lists of [oneWayFollower, { handle: "mate_bob" }]) {
      const viewer = lazy("mate_bob", lists);
      const ids = (await memoryPintDropStore.listVisible("the-crown", viewer)).map((d) => d.id);
      expect(ids).toEqual(expect.arrayContaining(["pub", "anon"]));
      expect(ids).not.toContain("fr");
      expect(ids).not.toContain("leg");
      expect(viewer.followLists).toHaveBeenCalledTimes(1);
    }
  });

  it("the author sees own public/anonymous/friends, but NOT legacy on the public surface", async () => {
    seedAllLanes();
    const dtos = await memoryPintDropStore.listVisible("the-crown", author);
    const ids = dtos.map((d) => d.id);
    expect(ids).toEqual(expect.arrayContaining(["pub", "anon", "fr"]));
    // Legacy is ledger-only — even the author reads it via listLegacyForVenue.
    expect(ids).not.toContain("leg");
  });

  it("legacy reads ONLY via listLegacyForVenue", async () => {
    seedAllLanes();
    const legacy = await memoryPintDropStore.listLegacyForVenue("the-crown");
    expect(legacy.map((d) => d.id)).toEqual(["leg"]);
    // And a public read at the same venue never includes it, for any viewer.
    const pub = await memoryPintDropStore.listVisible("the-crown", oneWayFollower);
    expect(pub.map((d) => d.id)).not.toContain("leg");
  });

  it("authorHandle scopes the public feed to one handle", async () => {
    seedAllLanes();
    addPintDrop(
      makeDrop({
        id: "other-pub",
        handle: "other_ale",
        visibility: "public",
        createdAt: "2026-01-06T00:00:00.000Z",
      }),
    );
    const mine = await memoryPintDropStore.listVisible("the-crown", undefined, "author_ale");
    const ids = mine.map((d) => d.id);
    expect(ids).toContain("pub");
    expect(ids).not.toContain("other-pub");
    expect(ids).not.toContain("fr");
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

  it("toDTO keeps the real handle for public/friends/legacy (not anonymised)", () => {
    for (const v of ["public", "friends", "legacy"] as const) {
      const dto = toDTO(makeDrop({ handle: secret, visibility: v }) as PersistableDrop);
      expect(dto.handle).toBe(secret);
    }
  });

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

  it("friends drop: null for stranger and one-way follower; resolves for mutual/author", async () => {
    addPintDrop(makeDrop({ id: "fr1", visibility: "friends" }));
    expect(await getPintDropById("fr1")).toBeNull(); // anonymous viewer
    expect(await getPintDropById("fr1", stranger)).toBeNull();
    expect(await getPintDropById("fr1", oneWayFollower)).toBeNull();
    expect(await getPintDropById("fr1", mutual)).not.toBeNull();
    expect(await getPintDropById("fr1", author)).not.toBeNull();
  });

  it("legacy drop: null on the permalink for everyone but the author", async () => {
    addPintDrop(makeDrop({ id: "leg1", visibility: "legacy" }));
    expect(await getPintDropById("leg1")).toBeNull();
    expect(await getPintDropById("leg1", oneWayFollower)).toBeNull();
    expect(await getPintDropById("leg1", author)).not.toBeNull();
  });

  it("public drop resolves for any viewer (default-public safety)", async () => {
    addPintDrop(makeDrop({ id: "pub1", visibility: "public" }));
    // A drop with NO visibility field (old row) is treated as public too.
    addPintDrop(makeDrop({ id: "old1", visibility: undefined }));
    expect(await getPintDropById("pub1")).not.toBeNull();
    expect(await getPintDropById("old1", stranger)).not.toBeNull();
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

  it("uses only the verified handle for ledger ownership in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await memoryProfileStore.createOwned("mate_bob", "user-bob");
    const url = "http://localhost/api/ledger/the-crown?viewer=author_ale";
    const guest = await resolveViewerContextFromRequest(new Request(url), "author_ale", "handle-only");
    expect(guest).toBeUndefined();

    vi.mocked(callerUserId).mockResolvedValueOnce("user-bob");
    const request = new Request(url, { headers: { Authorization: "Bearer fake.jwt.token" } });
    const viewer = await resolveViewerContextFromRequest(request, "author_ale", "handle-only");
    expect(viewer).toEqual({ handle: "mate_bob" });
  });

  it("resolveViewerContextFromRequest uses JWT profile handle in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    addPintDrop(makeDrop({ id: "fr-jwt", visibility: "friends" }));
    await memoryProfileStore.createOwned("mate_bob", "user-bob");
    await memoryProfileStore.createOwned("author_ale", "user-author");
    await followStore().follow("mate_bob", "author_ale");
    await followStore().follow("author_ale", "mate_bob");

    vi.mocked(callerUserId).mockResolvedValueOnce("user-bob");

    const viewer = await resolveViewerContextFromRequest(
      new Request("http://localhost/api/pint-drops", {
        headers: { Authorization: "Bearer fake.jwt.token" },
      }),
      "rando",
    );
    expect(viewer?.handle).toBe("mate_bob");
    expect(viewer?.followingHandles?.has("author_ale")).toBe(true);
    expect(viewer?.mutualHandles?.has("author_ale")).toBe(true);
    expect(await getPintDropById("fr-jwt", viewer)).not.toBeNull();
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
