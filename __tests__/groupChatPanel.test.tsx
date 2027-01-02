// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: read }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/messages/MessageVenueCard", () => ({ default: ({ card }: { card: { name: string } }) => <b>{card.name}</b> }));

import GroupChatPicks from "@/components/messages/GroupChatPicks";
import { NOTE_MARK } from "@/lib/messageComposer";
import GroupPassport from "@/components/messages/GroupPassport";
import { activityPoll } from "@/lib/groupChatIdeas";
import type { MessageDTO } from "@/lib/messages";

let host: HTMLElement;
let root: Root;
const close = vi.fn();
const attachPoll = vi.fn();
const controls = { render: (message: MessageDTO) => <i>{message.id}</i>, attachPoll };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  read.mockReset();
  close.mockReset();
  attachPoll.mockReset();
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
  <GroupChatPicks controls={controls} title="Evening" viewer="ken" conversationId="evening" messages={messages} older onClose={close} />));
const press = (text: string) => act(async () =>
  [...document.querySelectorAll("button")].find(button => button.textContent === text)!.click());
const type = (field: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});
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

it("closes the group passport when consent ends, until it is opened again", async () => {
  const consent = (newValue: string) => act(async () => {
    const key = "pubmaxx:analytics-consent:v1";
    localStorage.setItem(key, newValue);
    window.dispatchEvent(new StorageEvent("storage", { key, newValue, storageArea: localStorage }));
  });
  await consent("granted");
  await act(async () => root.render(<GroupPassport viewer="ken" groupId="evening" nights={[]} />));
  await act(async () => {
    const passport = host.querySelector("details")!;
    passport.open = true;
    passport.dispatchEvent(new Event("toggle"));
  });
  expect(host.textContent).toContain("No completed nights");
  await consent("denied");
  expect(host.textContent).toBe("");
  await consent("granted");
  expect(host.querySelector("details")!.open).toBe(false);
  expect(host.textContent).toBe("Group passport");
});

it("knows a suggested pub by its id, so a namesake cannot stand in and typed words stay", async () => {
  const twin = (n: number) => { const message = pub(n); if (message.attachment?.kind === "venue") message.attachment.card!.name = "Twin"; return message; };
  const options = () => [...document.querySelectorAll<HTMLInputElement>(".composerPollOptions input")];
  await show([twin(1), pub(2), pub(3)]);
  await press("Vote on a pub");
  await show([pub(2), pub(3), twin(4)]);
  expect(options().map(field => field.value).toSorted()).toEqual(["Pub 2 · Camden", "Pub 3 · Camden"]);
  await press("Add an option");
  await type(options().at(-1)!, "Twin · Camden");
  expect(options()).toHaveLength(3);
  await show([pub(2), pub(3)]);
  expect(options().at(-1)!.value).toBe("Twin · Camden");
});

it("shows photos and polls from an earlier page", async () => {
  await show([pub(4)]);
  read.mockImplementationOnce(page([
    row(2, { kind: "photo", url: "/photo", width: 4, height: 5 }),
    row(3, { kind: "poll", poll: { question: "When?", options: [], totalVotes: 0, viewerOptionIndex: null } }),
  ]));
  await press("Load earlier shares");
  expect(document.body.textContent).toContain("Recent photos (1)");
  expect(document.body.textContent).toContain("Recent polls (1)");
});

it("drops a withdrawn pub from an unsent poll and keeps what the person wrote", async () => {
  await show([pub(1), pub(2), pub(3)]);
  await press("Vote on a pub");
  const field = [...document.querySelectorAll<HTMLInputElement>(".composerPollOptions input")].at(-1)!;
  const mine = field.value === "Pub 1 · Camden" ? "Pub 2 · Camden" : "Pub 1 · Camden";
  await type(field, "The river walk");
  await show([pub(1), pub(2), pub(3)].map(message => message.id === `m${mine[4]}` ? { ...message, unsent: true } : message));
  await press("Attach poll");
  const { options } = attachPoll.mock.calls[0]![0];
  expect(options).toHaveLength(2);
  expect(options).toContain("The river walk");
  expect(options).not.toContain(mine);
});

it("keeps a half-written poll while the person looks at another list", async () => {
  await show([{ ...pub(1), body: "List · Birthday" }, { ...pub(2), body: `List · Birthday${NOTE_MARK}see you there` }, { ...pub(3), body: "List · Dinner" }]);
  const select = (name: string) => act(async () => {
    const field = document.querySelector("select")!;
    field.value = name;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const question = () => document.querySelector<HTMLInputElement>(".composerPollComposer input")!.value;
  await select("birthday");
  expect(pubs().toSorted()).toEqual(["Pub 1", "Pub 2"]);
  await press("Vote on a pub");
  await type(document.querySelector<HTMLInputElement>(".composerPollComposer input")!, "Who can make Sunday?");
  await select("dinner");
  expect(question()).toBe("Who can make Sunday?");
  await press("Attach poll");
  expect(attachPoll.mock.calls[0]![0].options.toSorted()).toEqual(["Pub 1 · Camden", "Pub 2 · Camden"]);
});

it("starts a new activity poll unticked, even when the same choice wins again", async () => {
  const ballot = (n: number, votes: number) => row(n, { kind: "poll", poll: { question: activityPoll.question, totalVotes: votes,
    viewerOptionIndex: null, options: activityPoll.options.map((label, index) => ({ label, index, votes: index === 1 ? votes : 0 })) } });
  const top = () => [...document.querySelectorAll("label")].find(label => label.textContent!.includes("top vote"))!.querySelector("input")!;
  await show([pub(114), pub(116), ballot(120, 2)]);
  await act(async () => document.querySelector<HTMLInputElement>(".groupChatOptions input")!.click());
  expect(top().checked).toBe(false);
  await act(async () => top().click());
  await show([pub(114), pub(116), ballot(120, 3)]);
  expect(top().checked).toBe(true);
  await show([pub(114), pub(116), ballot(120, 3), ballot(121, 3)]);
  expect(top().checked).toBe(false);
});

it("starts a new route when the person opens another list", async () => {
  await show([["Birthday", 1], ["Birthday", 2], ["Dinner", 3], ["Dinner", 1]]
    .map(([name, n], i) => ({ ...pub(n as number), id: `s${i}`, visibilitySequence: String(i + 1), body: `List · ${name}` })));
  const select = (name: string) => act(async () => {
    const field = document.querySelector("select")!;
    field.value = name;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await select("birthday");
  const stop = () => [...document.querySelectorAll("label")].find(label => label.textContent?.endsWith("Pub 1 · Camden"))!.querySelector("input")!;
  await act(async () => stop().click());
  expect(stop().checked).toBe(true);
  await select("dinner");
  expect(stop().checked).toBe(false);
});
