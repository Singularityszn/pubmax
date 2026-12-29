// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { DidTheyCome } from "@/components/business/TableRequests";
import TableService from "@/components/business/TableService";
import type { DueTableRequest, TableInbox } from "@/components/business/useTableInbox";
import type { WalkIn } from "@/lib/tableService";

const send = vi.hoisted(() => vi.fn<typeof fetch>());
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: send }));

let root: Root;
let host: HTMLDivElement;
const at = Date.parse("2026-12-29T19:00:00Z");
const inbox: TableInbox = {
  at, requests: [], waiting: 0, began: 0, failed: false, refresh: vi.fn(), change: vi.fn(), data: null,
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("records attendance from a waiting list after the requested stay", async () => {
  const row: DueTableRequest = { id: "one", date: "2026-12-29", time: "13:00", due: true, outcome: "waitlisted", fixture: null,
    name: "Sam", partySize: 8, contactKind: "email", contactValue: "test@example.org", note: null, createdAt: "" };
  const answer = vi.fn(async () => true);
  await act(async () => root.render(<DidTheyCome pub={{ venueId: "pub", name: "The pub", area: "", state: "verified" }}
    areas={[]} inbox={{ ...inbox, requests: [row] }} answers={{ holds: [], answer, keep: answer, confirm: answer, answered: [] }} />));
  const came = host.querySelector<HTMLButtonElement>('[aria-label="They came: Sam"]');
  expect(came).not.toBeNull();
  await act(async () => came!.click());
  expect(answer).toHaveBeenCalledWith(row, "came");
});

it("retries an uncertain walk-in once and gives a second party of the same size a fresh ticket after a refresh", async () => {
  const show = (parties: WalkIn[], failed = false) => act(async () => root.render(
    <TableService venueId="pub" areas={[]} holds={[]} inbox={{ ...inbox, failed, data: {
      requests: [], status: "ready", floor: { open: false, revision: 0, parties },
    } }} />));
  const add = () => act(async () => {
    host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  const ticket = (index: number) => JSON.parse(String(send.mock.calls[index]?.[1]?.body)).floor.id as string;
  send.mockRejectedValueOnce(new Error("Lost answer")).mockRejectedValueOnce(new Error("Lost answer")).mockResolvedValueOnce(Response.json({ saved: true }));
  await show([]);
  await add();
  const id = ticket(0);
  expect(id).toBeTruthy();
  expect(host.textContent).toContain("Retry this group");
  expect(host.textContent).toContain("Start a new group");
  await show([], true);
  expect(host.querySelector("form")).toBeNull();
  await show([]);
  await add();
  expect(ticket(1)).toBe(id);
  await show([{ id, size: 2, joinedAt: new Date(at).toISOString(), seatedAt: null, areaId: null }]);
  expect(host.textContent).not.toContain("Retry this group");
  expect(host.textContent).toContain("Add to waiting list");
  await show([]);
  await add();
  expect(ticket(2)).not.toBe(id);
});
