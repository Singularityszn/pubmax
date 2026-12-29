import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startRlsSession, type RlsSession } from "../scripts/rls/session-harness.mjs";

import { postgresSkipReason } from "./helpers/postgres";

type PublicDrop = { id: string; handle: string; venueId: string };
type PublicFeed = { drops: PublicDrop[]; passportAreas?: string[] };

const AUTHORS = ["durable_privacy_author", "apubmaxxer"] as const;
const LIVE_VENUE = "venue-eltcmh"; // City of London
const ANONYMOUS_VENUE = "venue-wrpmzq"; // Hackney
const RETIRED_VENUE = "venue-1pfnt71"; // Camden
const skipReason = postgresSkipReason();
const nativeFetch = globalThis.fetch;
let session: RlsSession | null = null;
let GET: typeof import("@/app/api/pint-drops/route").GET;

// Who sees a drop, signed in. One pub and one borough for each drop.
const PEOPLE = ["mx_author", "mx_gone", "mx_stranger", "mx_follower", "mx_mutual", "mx_blocked", "mx_muted"] as const;
type Person = (typeof PEOPLE)[number];
const MATRIX_DROPS = {
  public: { author: "mx_author", venue: "venue-lukeav", borough: "Westminster", status: "visible", visibility: "public" },
  friends: { author: "mx_author", venue: "venue-1226a9v", borough: "Islington", status: "visible", visibility: "friends" },
  hidden: { author: "mx_author", venue: "venue-tsa0sp", borough: "Lambeth", status: "hidden", visibility: "public" },
  retired: { author: "mx_author", venue: "venue-ox29s4", borough: "Southwark", status: "visible", visibility: "public" },
  gonePublic: { author: "mx_gone", venue: "venue-1cti8so", borough: "Tower Hamlets", status: "visible", visibility: "public" },
  goneFriends: { author: "mx_gone", venue: "venue-1p7446h", borough: "Greenwich", status: "visible", visibility: "friends" },
} as const;
type MatrixDrop = keyof typeof MATRIX_DROPS;
const MATRIX_KEYS = Object.keys(MATRIX_DROPS) as MatrixDrop[];
// "out" is the list of people the viewer follows. "in" is the list of people who follow the viewer.
const follows: { reads: number; fail: "" | "all" | "out" | "in" } = { reads: 0, fail: "" };

function matrixId(group: number, row: number): string {
  return `c1980000-0000-4000-${8003 + group}-${String(row + 1).padStart(12, "0")}`;
}
const userOf = (person: Person) => matrixId(0, PEOPLE.indexOf(person));
const profileOf = (person: Person) => matrixId(1, PEOPLE.indexOf(person));
const matrixDropId = (drop: MatrixDrop) => matrixId(2, MATRIX_KEYS.indexOf(drop));

/** One read of the public route with the person's own token: the matrix drops and the author's boroughs. */
async function seenBy(person: Person | null, query: string): Promise<{ drops: MatrixDrop[]; areas?: string[] }> {
  const headers = person ? { Authorization: `Bearer matrix-${userOf(person)}` } : undefined;
  const response = await GET(new Request(`http://localhost/api/pint-drops?${query}`, { headers }));
  expect(response.status).toBe(200);
  const feed = (await response.json()) as PublicFeed;
  const ids = feed.drops.map((drop) => drop.id);
  return { drops: MATRIX_KEYS.filter((drop) => ids.includes(matrixDropId(drop))), areas: feed.passportAreas };
}

function dropId(authorIndex: number, row: number): string {
  return `c1980000-0000-4000-8000-${String(authorIndex * 10 + row).padStart(12, "0")}`;
}

function sql(statement: string): void {
  if (!session) throw new Error("Pint privacy proof has no database session");
  const result = session.sql(statement);
  if (!result.ok) throw new Error(result.err);
}

async function readFeed(author?: string): Promise<PublicFeed> {
  const url = new URL("http://localhost/api/pint-drops?city=london");
  if (author) url.searchParams.set("author", author);
  // No viewer, bearer or moderator credentials: this is the public route.
  const response = await GET(new Request(url));
  expect(response.status).toBe(200);
  return response.json() as Promise<PublicFeed>;
}

beforeAll(async () => {
  if (skipReason) return;
  session = await startRlsSession();
  try {
    vi.stubEnv("SUPABASE_URL", session.restBaseUrl);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", session.serviceRoleKey);
    vi.stubEnv("SUPABASE_STORAGE_BUCKET", "pint-drops");
    vi.stubEnv("VERCEL_ENV", "preview");
    const restBaseUrl = session.restBaseUrl;
    const origin = new URL(restBaseUrl).origin;
    // The real Supabase client talks to real PostgREST. Only its Supabase URL
    // prefix is adapted. The transport cannot contact another HTTP origin.
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const requested = input instanceof Request ? input.url : String(input);
      if (new URL(requested).origin !== origin) throw new Error("Pint privacy proof forbids external HTTP");
      const { pathname } = new URL(requested);
      // The harness has no auth server. A matrix token names its own account and nothing else.
      if (pathname === "/auth/v1/user") {
        const sent = new Headers(input instanceof Request ? input.headers : init?.headers).get("authorization");
        const id = /^Bearer matrix-([0-9a-f-]{36})$/.exec(sent ?? "")?.[1];
        return Promise.resolve(Response.json(id ? { id, aud: "authenticated", role: "authenticated" } : {}, { status: id ? 200 : 401 }));
      }
      if (pathname.endsWith("/follows")) {
        follows.reads += 1;
        const list = new URL(requested).searchParams.has("follower_id") ? "out" : "in";
        // The client retries a 503 for seconds. A 500 fails at once.
        if (follows.fail === "all" || follows.fail === list) {
          return Promise.resolve(Response.json({ message: "follows are down" }, { status: 500 }));
        }
      }
      const local = requested.replace(`${restBaseUrl}/rest/v1`, restBaseUrl);
      return nativeFetch(input instanceof Request ? new Request(local, input) : local, init);
    });
    vi.resetModules();
    const { pintDropsStore, supabasePintDropStore } = await import("@/lib/pintDropsStore");
    expect(pintDropsStore()).toBe(supabasePintDropStore);
    ({ GET } = await import("@/app/api/pint-drops/route"));
    const { getVenueIndex } = await import("@/lib/venueIndex");
    const venues = await getVenueIndex();
    expect(venues.get(LIVE_VENUE)?.borough).toBe("City of London");
    expect(venues.get(ANONYMOUS_VENUE)?.borough).toBe("Hackney");
    expect(venues.get(RETIRED_VENUE)?.borough).toBe("Camden");

    for (const [index, author] of AUTHORS.entries()) {
      const userId = `c1980000-0000-4000-8001-${String(index + 1).padStart(12, "0")}`;
      const profileId = `c1980000-0000-4000-8002-${String(index + 1).padStart(12, "0")}`;
      sql(`insert into auth.users(id) values ('${userId}');
        insert into public.profiles(id,user_id,handle,display_name)
        values ('${profileId}','${userId}','${author}','Live public author');
        insert into public.pint_drops
          (id,handle,venue_id,drink,price_gbp,passed_down_note,era,provenance,status,visibility,created_at,author_retired_at)
        values
          ('${dropId(index, 1)}','${author}','${LIVE_VENUE}','',null,'Public observation','','anecdote','visible','public','2026-01-01T12:00:00Z',null),
          ('${dropId(index, 2)}','${author}','${ANONYMOUS_VENUE}','',null,'Anonymous observation','','anecdote','visible','anonymous','2026-01-02T12:00:00Z',null),
          ('${dropId(index, 3)}','${author}','${RETIRED_VENUE}','',null,'Retained observation','','anecdote','visible','public','2026-01-03T12:00:00Z','2026-01-04T12:00:00Z');`);
    }
    sql(`insert into public.pint_drops
      (id,handle,venue_id,drink,price_gbp,passed_down_note,era,provenance,status,visibility,created_at)
      values ('${dropId(2, 1)}','unrelated_public_author','${LIVE_VENUE}','',null,'Unrelated observation','','anecdote','visible','public','2026-01-05T12:00:00Z');`);
    sql(PEOPLE.map((person) => `insert into auth.users(id) values ('${userOf(person)}');
      insert into public.profiles(id,user_id,handle,display_name)
      values ('${profileOf(person)}','${userOf(person)}','${person}','Matrix person');`).join("\n"));
    sql(MATRIX_KEYS.map((key, index) => {
      const drop = MATRIX_DROPS[key];
      return `insert into public.pint_drops
        (id,handle,venue_id,drink,price_gbp,passed_down_note,era,provenance,status,visibility,created_at,author_retired_at)
        values ('${matrixDropId(key)}','${drop.author}','${drop.venue}','',null,'Matrix observation','','anecdote',
          '${drop.status}','${drop.visibility}','2026-02-0${index + 1}T12:00:00Z',${key === "retired" ? "'2026-03-01T12:00:00Z'" : "null"});`;
    }).join("\n"));
    // The follower follows one way. The mutual, blocked and muted people follow both ways.
    // Both authors block the blocked person. Both authors and the muted person mute each other.
    const authors = ["mx_author", "mx_gone"] as const;
    const edges = authors.flatMap((author) => [
      ["mx_follower", author], ["mx_mutual", author], [author, "mx_mutual"], ["mx_blocked", author], [author, "mx_blocked"],
      ["mx_muted", author], [author, "mx_muted"],
    ] as const);
    sql(`insert into public.follows(follower_id,followee_id) values
      ${edges.map(([from, to]) => `('${profileOf(from)}','${profileOf(to)}')`).join(",")};
      insert into public.social_blocks(blocker_profile_id,blocked_profile_id)
      values ('${profileOf("mx_author")}','${profileOf("mx_blocked")}'), ('${profileOf("mx_gone")}','${profileOf("mx_blocked")}');
      insert into public.social_mutes(muter_profile_id,muted_profile_id) values
      ${authors.flatMap((author) => [[author, "mx_muted"], ["mx_muted", author]] as const)
        .map(([from, to]) => `('${profileOf(from)}','${profileOf(to)}')`).join(",")};
      insert into public.private_social_accounts(clerk_user_id,supabase_user_id,profile_id,ownership_state)
      values ('matrix-gone','${userOf("mx_gone")}','${profileOf("mx_gone")}','suspended');`);
  } catch (error) {
    await session.stop();
    session = null;
    throw error;
  }
}, 600_000);

afterAll(async () => {
  try { await session?.stop(); } finally {
    session = null;
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

describe.skipIf(skipReason !== null)("durable public Pint Drop author privacy", () => {
  it.each(AUTHORS)("returns only live attributed rows and geography for %s", async (author) => {
    const index = AUTHORS.indexOf(author);
    const feed = await readFeed(author);
    expect(feed.drops.map((drop) => drop.id)).toEqual([dropId(index, 1)]);
    expect(feed.drops[0]).toMatchObject({ handle: author, venueId: LIVE_VENUE });
    expect(feed.passportAreas).toEqual(["City of London"]);
  });

  it("keeps anonymous and retired observations visible without attributing them", async () => {
    const feed = await readFeed();
    for (const index of [0, 1]) {
      expect(feed.drops.find((drop) => drop.id === dropId(index, 1)))
        .toMatchObject({ handle: AUTHORS[index], venueId: LIVE_VENUE });
      expect(feed.drops.find((drop) => drop.id === dropId(index, 2)))
        .toMatchObject({ handle: "a PUBMAXXER", venueId: ANONYMOUS_VENUE });
      expect(feed.drops.find((drop) => drop.id === dropId(index, 3)))
        .toMatchObject({ handle: "a PUBMAXXER", venueId: RETIRED_VENUE });
    }
    expect(feed.drops.find((drop) => drop.id === dropId(2, 1)))
      .toMatchObject({ handle: "unrelated_public_author" });
    expect(feed).not.toHaveProperty("passportAreas");
  });
});

describe.skipIf(skipReason !== null)("durable Pint Drop visibility for each viewer", () => {
  // A hidden drop and a withdrawn account's drops reach nobody here.
  // This read has never read blocks or mutes. Those two rows record what it does today, not the wanted rule.
  const EVERYONE: MatrixDrop[] = ["public", "retired"];
  const FRIENDS: MatrixDrop[] = ["public", "friends", "retired"];
  const VIEWERS: [string, Person | null, MatrixDrop[]][] = [
    ["a signed-out visitor", null, EVERYONE],
    ["a stranger", "mx_stranger", EVERYONE],
    ["a one-way follower", "mx_follower", EVERYONE],
    ["a mutual follower", "mx_mutual", FRIENDS],
    ["a blocked mutual follower (today's behaviour, not the wanted rule)", "mx_blocked", FRIENDS],
    ["a muted mutual follower (today's behaviour, not the wanted rule)", "mx_muted", FRIENDS],
    ["the author", "mx_author", FRIENDS],
  ];

  it.each(VIEWERS)("shows %s the same drops in the pub, city and author reads", async (_name, person, expected) => {
    expect((await seenBy(person, "city=london")).drops).toEqual(expected);
    for (const drop of MATRIX_KEYS) {
      const pub = await seenBy(person, `venueId=${MATRIX_DROPS[drop].venue}`);
      expect(pub.drops).toEqual(expected.includes(drop) ? [drop] : []);
    }
    // A retired drop loses its name, so only its author reads it by name. It adds no borough.
    const named = expected.filter((drop) => drop !== "retired" || person === "mx_author");
    const areas = expected.filter((drop) => drop !== "retired").map((drop) => MATRIX_DROPS[drop].borough).sort();
    expect(await seenBy(person, "city=london&author=mx_author")).toEqual({ drops: named, areas });
  });

  it("reads the follow lists only when a friends drop of another person is a candidate", async () => {
    follows.reads = 0;
    await seenBy("mx_stranger", `venueId=${MATRIX_DROPS.public.venue}`);
    await seenBy("mx_mutual", "city=manchester");
    await seenBy("mx_author", `venueId=${MATRIX_DROPS.friends.venue}`);
    expect(follows.reads).toBe(0);
    await seenBy("mx_mutual", `venueId=${MATRIX_DROPS.friends.venue}`);
    expect(follows.reads).toBeGreaterThan(0);
  });

  // The lists are read together as one mutual list. One of them failing alone fails that read.
  it.each(["all", "out", "in"] as const)("hides a friends drop from a mutual follower when the follow read fails (%s)", async (fail) => {
    follows.fail = fail;
    try {
      expect((await seenBy("mx_mutual", "city=london")).drops).toEqual(EVERYONE);
      expect(await seenBy("mx_mutual", "city=london&author=mx_author")).toEqual({ drops: ["public"], areas: ["Westminster"] });
      expect((await seenBy("mx_author", `venueId=${MATRIX_DROPS.friends.venue}`)).drops).toEqual(["friends"]);
    } finally {
      follows.fail = "";
    }
  });
});
