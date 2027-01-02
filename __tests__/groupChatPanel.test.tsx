// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: read }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/messages/MessageVenueCard", () => ({ default: ({ card }: { card: { name: string } }) => <b>{card.name}</b> }));

import GroupChatPicks from "@/components/messages/GroupChatPicks";
import type { MessageDTO } from "@/lib/messages";

let host: HTMLElement;
let root: Root;
const close = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  read.mockReset();
  close.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const row = (n: number, attachment?: unknown) => ({
  id: `m${n}`, visibilitySequence: String(n), conversationId: "evening", senderHandle: "tom", body: "", read: true,
  flagged: false, createdAt: "2026-12-01T20:00:00Z", attachment,
}) as MessageDTO;
const pub = (n: number) => row(n, { kind: "venue", venueId: `venue-${n}`, card: {
  venueId: `venue-${n}`, name: `Pub ${n}`, area: "Camden", planUrl: "/plan", priceGbp: null, mapUrl: "/map" } });
const page = (messages: MessageDTO[], hasOlderMessages = false) => async () => Response.json({
  conversation: { kind: "group", id: "evening", members: ["ken", "tom", "maya"] }, messages, hasOlderMessages });
const show = (messages: MessageDTO[]) => act(async () => root.render(
  <GroupChatPicks title="Evening" viewer="ken" conversationId="evening" messages={messages} older onClose={close} />));
const press = (text: string) => act(async () =>
  [...document.querySelectorAll("button")].find(button => button.textContent === text)!.click());
const pubs = () => [...document.querySelectorAll("b")].map(name => name.textContent);

it("reads an earlier page again when the chat refreshed before it arrived", async () => {
  await show([pub(5), row(6)]);
  let arrive!: (response: Response) => void;
  read.mockImplementationOnce(() => new Promise<Response>(resolve => { arrive = resolve; }));
  await press("Load earlier shares");
  await show([pub(5), row(6)]);
  read.mockImplementationOnce(page([pub(3), { ...pub(4), unsent: true }]));
  await act(async () => arrive(await page([pub(3), pub(4)])()));
  expect(pubs().toSorted()).toEqual(["Pub 3", "Pub 5"]);
});

it("reads earlier pages again on a refresh, so a withdrawn pub leaves", async () => {
  await show([pub(5), row(6)]);
  read.mockImplementationOnce(page([pub(3), pub(4)], true)).mockImplementationOnce(page([pub(1), pub(2)]));
  await press("Load earlier shares");
  await press("Load earlier shares");
  expect(pubs()).toHaveLength(5);

  read.mockImplementationOnce(page([pub(3), pub(4)], true)).mockImplementationOnce(page([{ ...row(1), unsent: true }, pub(2)]));
  await show([pub(5), row(6)]);
  expect(pubs().toSorted()).toEqual(["Pub 2", "Pub 3", "Pub 4", "Pub 5"]);

  read.mockRejectedValueOnce(new TypeError("network"));
  await show([pub(5), row(6), row(7)]);
  expect(pubs()).toEqual(["Pub 5"]);
  expect(document.body.textContent).toContain("Try again");
  expect(close).not.toHaveBeenCalled();
});
