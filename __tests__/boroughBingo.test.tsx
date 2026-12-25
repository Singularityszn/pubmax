import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Borough bingo (launch review D8): 33 squares, breadth never volume, the
// owner reads the card, a mutual the count, a stranger nothing, and a share
// link exists only at 11, 22 and 33 for a mark the server counted itself.

vi.mock("@/lib/authedFetch", () => ({ authedFetch: vi.fn() }));

import BoroughBingo from "@/components/profile/BoroughBingo";
import { LONDON_BOROUGHS } from "@/lib/boroughs";
import {
  boroughBingoSharePath,
  mintBoroughBingoShare,
  verifyBoroughBingoShare,
} from "@/lib/boroughBingoShare.server";
import { mintOwnBoroughBingoShare, type BoroughBingoMintDeps } from "@/lib/boroughBingoMint.server";

const ALL = [...LONDON_BOROUGHS];

describe("the profile component", () => {
  const twelve = ALL.slice(0, 12);
  const render = (isOwner: boolean, isMutual: boolean) =>
    renderToStaticMarkup(createElement(BoroughBingo, { handle: "sam", boroughs: twelve, isOwner, isMutual }));

  it("gives a mutual the count and no borough, and a stranger nothing", () => {
    const mutual = render(false, true);
    expect(mutual).toContain("12 of 33 boroughs");
    expect(mutual).not.toContain("boroughBingo__square");
    for (const name of twelve) expect(mutual).not.toContain(name);
    expect(render(false, false)).toBe("");
  });
});

describe("the share link", () => {
  it("round-trips a mark for the handle it names and refuses anything else", () => {
    const token = mintBoroughBingoShare("Sam", 22, 1_000);
    expect(verifyBoroughBingoShare(token, "sam")).toEqual({ handle: "sam", mark: 22, issuedAt: 1_000 });
    expect(verifyBoroughBingoShare(token, "alex")).toBeNull();
    const [, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ v: 1, h: "sam", m: 33, iat: 1 }), "utf8").toString("base64url");
    expect(verifyBoroughBingoShare(`${forged}.${sig}`, "sam")).toBeNull();
    expect(() => mintBoroughBingoShare("sam", 12 as never)).toThrow();
    expect(boroughBingoSharePath("sam", "t")).toBe("/u/sam/boroughs/t");
  });

  function deps(count: number, caller: string | null = "user-sam"): BoroughBingoMintDeps {
    const ids = ALL.slice(0, count).flatMap((name, index) => [`v-${index}`, `v-${index}-again`]);
    return {
      verifyCaller: async () => caller,
      profile: async (handle) => (handle === "sam" ? { userId: "user-sam", tombstoned: false } : null),
      venueIds: async () => ids,
      // Two pubs in each borough: the second fills nothing more.
      borough: async (id) => ALL[Number(id.split("-")[1])] ?? null,
      now: () => 5,
    };
  }
  const request = new Request("http://localhost/api/profiles/sam/borough-bingo");

  it("signs the highest mark the server counted, for the owner only", async () => {
    const minted = await mintOwnBoroughBingoShare(request, "sam", deps(23));
    expect(minted).toMatchObject({ ok: true, mark: 22 });
    if (!minted.ok) throw new Error("expected a link");
    const token = decodeURIComponent(minted.path.split("/").at(-1)!);
    expect(verifyBoroughBingoShare(token, "sam")?.mark).toBe(22);

    expect(await mintOwnBoroughBingoShare(request, "sam", deps(23, "user-alex"))).toMatchObject({ ok: false, status: 403 });
    expect(await mintOwnBoroughBingoShare(request, "sam", deps(23, null))).toMatchObject({ ok: false, status: 403 });
    expect(await mintOwnBoroughBingoShare(request, "sam", deps(10))).toMatchObject({ ok: false, status: 409 });
    expect(await mintOwnBoroughBingoShare(request, "nobody", deps(33))).toMatchObject({ ok: false, status: 404 });
  });
});
