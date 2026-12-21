"use client";

import { accountBoundFetch, type AccountAuthSnapshot } from "@/lib/accountBoundFetch";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import {
  BOARD_READ_KEYLESS_CODE,
  boardPriceGbp,
  parseBoardReadAnswer,
  type BoardRead,
  type BoardReadProposal,
} from "@/lib/boardRead";
import { validateCommunityPrice } from "@/lib/communityPrice";
import { attachPhotos, photoFitMessage } from "@/lib/attachPhotos";
import type { BoardRowDraft } from "@/lib/menuScan";
import type { MenuCheckReceipt } from "@/lib/menuCheck";
import {
  readContributionGateStatus,
  type ContributionGateStatus,
} from "@/lib/contributionGateStatus";

const READ_FAILED = "The Pal could not read that board. Try again.";
const WRITE_FAILED = "Could not save the menu. Try again.";

export type BoardReadResult =
  | ({ ok: true; photoSha256: string } & BoardRead)
  | { ok: false; kind: "gate"; status: ContributionGateStatus; error: string }
  | { ok: false; kind: "keyless"; error: string }
  | { ok: false; kind: "error"; error: string };

type ErrorBody = { error?: unknown; code?: unknown; status?: unknown };

export async function readBoard(
  auth: AccountAuthSnapshot,
  venueId: string,
  photo: File,
): Promise<BoardReadResult> {
  const form = new FormData();
  form.set("venueId", venueId);
  let res: Response;
  try {
    await attachPhotos(form, { photo });
    res = await accountBoundFetch(auth, "/api/board-reads", { method: "POST", body: form });
  } catch (error) {
    return { ok: false, kind: "error", error: photoFitMessage(error, offlineOrMessage(READ_FAILED)) };
  }
  const body = (await res.json().catch(() => ({}))) as ErrorBody & {
    photo?: { sha256?: unknown };
    proposals?: unknown;
    keptOut?: unknown;
  };
  if (res.ok) {
    // The server already parsed the model; this parses the server, so a card
    // never prints a row the leaf would not have kept. The food lines come
    // back through the same parser with their own kind.
    const read = parseBoardReadAnswer({
      rows: [
        ...(Array.isArray(body.proposals) ? body.proposals : []).map((row) => ({
          ...(row as Record<string, unknown>),
          kind: "drink",
        })),
        ...(Array.isArray(body.keptOut) ? body.keptOut : []).map((row) => ({
          ...(row as Record<string, unknown>),
          kind: "food",
        })),
      ],
    });
    const sha = typeof body.photo?.sha256 === "string" ? body.photo.sha256 : "";
    return { ok: true, photoSha256: sha, ...read };
  }
  if (body.code === BOARD_READ_KEYLESS_CODE) {
    return { ok: false, kind: "keyless", error: errorMessageFrom(body, READ_FAILED) };
  }
  const status = readContributionGateStatus(body.status);
  if (status) return { ok: false, kind: "gate", status, error: errorMessageFrom(body, READ_FAILED) };
  return { ok: false, kind: "error", error: errorMessageFrom(body, READ_FAILED) };
}



export function boardRowDraft(proposal: BoardReadProposal): BoardRowDraft {
  return { ...proposal, priceGbp: boardPriceGbp(proposal.pricePence), ticked: true };
}

export async function confirmBoardRows(
  auth: AccountAuthSnapshot, venueId: string, rows: readonly BoardRowDraft[], photo: File, requestId: string,
): Promise<
  | { ok: true; receipt: MenuCheckReceipt }
  | { ok: false; error: string; status?: ContributionGateStatus }
> {
  const lines = [];
  for (const row of rows.filter((item) => item.ticked)) {
    const price = validateCommunityPrice({ venueId, drinkCategory: row.category, priceGbp: row.priceGbp });
    if (!price.ok) return { ok: false, error: price.error };
    if (!row.name.trim()) return { ok: false, error: "Name each selected drink." };
    lines.push({
      name: row.name, category: row.category, measure: row.measure, measureLabel: row.measureLabel,
      pricePence: Math.round(price.value.priceGbp * 100),
    });
  }
  const form = new FormData();
  form.set("kind", "menu-check");
  form.set("venueId", venueId);
  form.set("rows", JSON.stringify(lines));
  form.set("clientRequestId", requestId);
  try {
    await attachPhotos(form, { menu_photo: photo });
    const response = await accountBoundFetch(auth, "/api/price-submit", { method: "POST", body: form });
    const body = await response.json();
    if (response.ok && typeof body.id === "string" && typeof body.checkedAt === "string" && Number.isFinite(Date.parse(body.checkedAt))) {
      return { ok: true, receipt: { id: body.id, checkedAt: body.checkedAt } };
    }
    return { ok: false, status: readContributionGateStatus(body.status) ?? undefined, error: errorMessageFrom(body, WRITE_FAILED) };
  } catch (error) {
    return { ok: false, error: photoFitMessage(error, offlineOrMessage(WRITE_FAILED)) };
  }
}
