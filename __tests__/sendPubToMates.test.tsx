// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const inbox = vi.hoisted(() => vi.fn());
vi.mock("@/lib/messagesInboxClient", () => ({ readMessagesInbox: inbox, invalidateMessagesInbox: vi.fn() }));
const post = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());
const account = vi.hoisted(() => ({ id: "a" }));
vi.mock("@/lib/postMessage", () => ({ postMessage: post }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ accountRevision: 1, user: account }) }));
vi.mock("@/components/auth/useViewerHandle", () => ({ useViewerHandle: () => "karan" }));
vi.mock("@/components/media/useVisibleVenuePhoto", () => ({ useVisibleVenuePhoto: () => null }));
vi.mock("@/components/messages/useMessageMates", () => ({
  useMessageMates: () => ({ mates: ["maya", "tom", "constructor"].map((handle) => ({ handle })), status: "ready", retry: vi.fn() }),
}));

import SendPubToMates from "@/components/messages/SendPubToMates";
import type { MessageVenueCard } from "@/lib/messageAttachments";

type Answer = "ok" | "lost" | "refused" | "fault";
let answers: Record<string, Answer[]>;
let sends: { mate: string; id: string; venueId: string; body: string }[];
let host: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  sessionStorage.clear();
  push.mockReset();
  account.id = "a";
  answers = Object.create(null);
  sends = [];
  post.mockImplementation(async (address: string, body: Record<string, string>) => {
    if (body.action === "open") return Response.json({ conversationId: body.other });
    const mate = address.split("/").at(-1)!;
    sends.push({ mate, id: body.clientMessageId!, venueId: body.venueId!, body: body.body! });
    const answer = answers[mate]?.shift() ?? "ok";
    if (answer === "lost") throw new TypeError("network");
    if (answer === "refused") return Response.json({ error: "You can't message this person." }, { status: 403 });
    return answer === "fault" ? Response.json({ error: "x" }, { status: 503 }) : Response.json({}, { status: 201 });
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const show = (venueId = "p1") => act(async () => root.render(
  <SendPubToMates pub={{ venueId, name: "The Lemon Tree", area: "Soho" } as MessageVenueCard} />));
const reload = async (venueId?: string) => {
  await act(async () => root.unmount());
  root = createRoot(host);
  await show(venueId);
};
const pick = async (...mates: string[]) => {
  for (const row of host.querySelectorAll("label")) {
    if (mates.some((mate) => row.textContent!.includes(mate))) await act(async () => row.querySelector("input")!.click());
  }
};
const press = (name: string, times = 1) => act(async () => {
  const button = [...host.querySelectorAll("button")].find((each) => each.textContent!.includes(name))!;
  for (let tap = 0; tap < times; tap += 1) button.click();
});
const lines = () => [...host.querySelectorAll(".mateRowLine")].map((line) => line.textContent);
const ticked = () => host.querySelectorAll("input:checked").length;
const idsFor = (mate: string) => new Set(sends.filter((sent) => sent.mate === mate).map((sent) => sent.id));

it("finishes a lost send after a reload without sending anybody the pub twice", async () => {
  answers.tom = ["lost"];
  await show();
  await pick("maya", "tom", "constructor");
  expect(ticked()).toBe(3);
  await press("Send to 3 friends", 2);
  expect(lines()).toEqual(["Sent", "May have it already", "Not sent yet"]);

  await reload();
  expect(sends).toHaveLength(2);
  expect(lines()).toEqual(["Sent", "May have it already", "Not sent yet"]);
  await press("Finish sending to 2 friends", 2);

  expect(sends.map((sent) => sent.mate)).toEqual(["maya", "tom", "tom", "constructor"]);
  expect(idsFor("tom").size).toBe(1);
  expect(sessionStorage).toHaveLength(0);
  await reload();
  expect(ticked()).toBe(0);
});

it("keeps one pub's and one account's batch away from another", async () => {
  answers.tom = ["lost"];
  await show();
  await pick("tom");
  await press("Send to 1 friend");
  await show("p2");
  expect([ticked(), ...lines()]).toEqual([0, "Your friend", "Your friend", "Your friend"]);
  account.id = "b";
  await reload("p1");
  expect(ticked()).toBe(0);
  account.id = "a";
  await reload("p1");
  await press("Finish sending to 1 friend");
  expect([idsFor("tom").size, push.mock.calls]).toEqual([1, [["/messages/tom"]]]);
});

it("tells a refusal from an unknown answer, and a later refusal does not settle the unknown", async () => {
  answers = { maya: ["refused"], tom: ["fault", "refused"] };
  await show();
  await pick("maya", "tom");
  await press("Send to 2 friends");
  expect(lines().slice(0, 2)).toEqual(["Didn’t send", "May have it already"]);
  await pick("maya");
  await press("Finish sending to 1 friend");
  expect(lines()[1]).toBe("May have it already");
  await press("Start over");
  expect([ticked(), sessionStorage.length]).toEqual([0, 0]);
});

it("still retries safely, and says so, when the browser stores nothing", async () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
  answers.tom = ["lost"];
  await show();
  await pick("tom");
  await press("Send to 1 friend");
  await reload();
  expect(host.textContent).toContain("Don’t reload until you finish.");
  await press("Finish sending to 1 friend", 2);
  expect([sends.length, idsFor("tom").size, push.mock.calls.length]).toEqual([2, 1, 1]);
});

it("shares a pub only with the chosen group, after confirmation, without duplicating a lost reply", async () => {
  inbox.mockResolvedValue({ status: 200, conversations: [
    { id: "notmine", title: "Other chat", kind: "group", memberHandles: ["maya", "tom"] },
    { id: "night", title: "Friday friends", kind: "group", memberHandles: ["karan", "maya", "tom"] },
    { id: "tom", kind: "direct", otherHandle: "tom" },
  ] });
  await show();
  await press("Save with friends");
  expect(host.textContent).not.toContain("Other chat");
  await press("Friday friends");
  expect(sends).toEqual([]);
  const listName = () => host.querySelector<HTMLInputElement>(".groupCollection input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(listName(), "Birthday");
    listName().dispatchEvent(new Event("input", { bubbles: true }));
  });
  answers.night = ["lost", "refused", "ok"];
  await press("Send to group", 2);
  expect(sends).toHaveLength(1);
  await press("Try again");
  await reload();
  await press("Save with friends");
  await press("Friday friends");
  expect([listName().value, listName().disabled]).toEqual(["Birthday", true]);
  await press("Send to group");
  expect(new Set(sends.map(row => row.body))).toEqual(new Set(["List · Birthday"]));
  expect(sends.map(row => row.mate)).toEqual(["night", "night", "night"]);
  expect(sessionStorage).toHaveLength(0);
  expect(sends[0]!.id).toBeTruthy();
  expect(idsFor("night").size).toBe(1);
  expect(push).toHaveBeenCalledWith("/messages/night");
});

it("warns against a reload when a group send cannot be remembered", async () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
  inbox.mockResolvedValue({ status: 200, conversations: [
    { id: "blocked-night", title: "Friday friends", kind: "group", memberHandles: ["karan", "maya", "tom"] },
  ] });
  answers["blocked-night"] = ["lost"];
  await show();
  await press("Save with friends");
  await press("Friday friends");
  expect(host.textContent).not.toContain("Don’t reload");
  await press("Send to group");
  expect(host.textContent).toContain("Don’t reload until you finish.");
  await press("Try again");
  expect(idsFor("blocked-night").size).toBe(1);
});

it("clears a group confirmation when another account takes over", async () => {
  inbox.mockResolvedValue({ status: 200, conversations: [
    { id: "night", title: "Friday friends", kind: "group", memberHandles: ["karan", "maya", "tom"] },
  ] });
  await show();
  await press("Save with friends");
  await press("Friday friends");
  expect(host.textContent).toContain("Send to group");
  account.id = "b";
  await show();
  expect(host.textContent).not.toContain("Friday friends");
  expect(host.textContent).not.toContain("Send to group");
  expect(sends).toEqual([]);
});
