// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { readPlanDraftEnvelope } from "@/lib/planDraft";
import { __resetWhatsOnListingStore, memoryWhatsOnListingStore } from "@/lib/whatsOnListingStore";
import quizFile from "@/public/data/whats_on/quiz_london.json";
import * as listingPage from "@/app/tonight/listing/[listingId]/page";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), notFound: () => { throw new Error("not found"); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/app/tonight/listing/[listingId]/ListingMap", () => ({ default: () => null }));
vi.mock("@/components/vibes/EventRsvpButton", () => ({ EventRsvpButton: () => null }));

const quiz = {
  id: "pubmax-quiz-fixture", venueId: "venue-1yd70c7", placeName: "The Lamb", kind: "quiz",
  title: "Sunday quiz", startsAt: "2027-06-06T18:45:00Z", endsAt: "2027-06-06T23:05:00Z",
  source: { label: "Question One", url: "https://questionone.com/venues/pubmax-quiz-fixture/" },
  observedAt: quizFile.generatedAt, confidence: "confirmed", publication: "approved",
} as const;
const props = { params: Promise.resolve({ listingId: quiz.id }), searchParams: Promise.resolve({}) };
const url = "https://pubmaxxing.com/tonight/listing/pubmax-quiz-fixture";
const rows: unknown[] = quizFile.rows;
const initial = rows.length;
afterEach(() => {
  rows.length = initial;
  __resetWhatsOnListingStore();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("carries a reviewed quiz from the bundled file to search and a signed-out London draft", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-06-06T12:00:00Z"));
  rows.push(quiz);
  const metadata = await listingPage.generateMetadata(props);
  expect(metadata.alternates?.canonical).toBe(url);
  expect(metadata.robots).toMatchObject({ index: true });
  const host = document.createElement("div");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(host);
  const page = await listingPage.default(props);
  await act(async () => root.render(page));
  expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();
  const start = [...host.querySelectorAll("button")].find(button => button.textContent === "Plan this");
  await act(async () => start!.click());
  await act(async () => root.unmount());
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({
    title: quiz.title, startTime: "2027-06-06T19:45", stops: [{ venueId: quiz.venueId }],
    explicitNightContext: { nightArea: "kings-cross" },
  });
  expect(push).toHaveBeenCalledWith("/plan");
});

it("offers the dated plan only for an exact first-party occurrence without making it searchable", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-06-06T12:00:00Z"));
  const detail = { ...props, searchParams: Promise.resolve({ at: quiz.startsAt }) };
  for (const confidence of ["listed", "derived"] as const) {
    await memoryWhatsOnListingStore.replaceKind("quiz", [{ ...quiz, publication: undefined, confidence }], quiz.observedAt);
    expect(await listingPage.generateMetadata(detail)).toMatchObject({ robots: { index: false } });
    const html = renderToStaticMarkup(await listingPage.default(detail));
    expect(html.includes("Plan this")).toBe(confidence === "listed");
    expect(html).not.toContain("https://schema.org/EventScheduled");
  }
});

it("removes a cancelled date and never revives the old bundle after withdrawal", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-06-06T12:00:00Z"));
  rows.push(quiz);
  await memoryWhatsOnListingStore.replaceKind("quiz", [{ ...quiz, publication: "cancelled" }], quiz.observedAt);
  expect(await listingPage.generateMetadata(props)).toMatchObject({ robots: { index: false } });
  const html = renderToStaticMarkup(await listingPage.default(props));
  expect(html).toMatch(/cancelled/i);
  expect(html).not.toContain(quiz.title);
  await memoryWhatsOnListingStore.replaceKind("quiz", [{ ...quiz, publication: "withdrawn" }], quiz.observedAt);
  await expect(listingPage.default(props)).rejects.toThrow("not found");
});

it("keeps the walk after midnight, switches pubs after a delay and refuses a guessed finish", async () => {
  const { meetingOptions } = await import("@/lib/vibesMeetings");
  const nearby = [
    { id: "a", name: "First", walkMinutes: 4, openingHours: { 0: [{ opens: "17:00", closes: "00:39" }], 1: [] } },
    { id: "b", name: "Second", walkMinutes: 6, openingHours: { 0: [{ opens: "17:00", closes: "01:15" }], 1: [] } },
  ];
  const concert = { ...quiz, kind: "music", title: "Sunday concert" };
  const now = Date.parse("2027-06-06T12:00:00Z");
  expect(meetingOptions(concert, nearby, now, 60).after).toBeNull();
  expect(meetingOptions(concert, nearby, now, 0).after).toMatchObject({ id: "a", time: "2027-06-07T00:09" });
  expect(meetingOptions(concert, nearby, now, 30).after).toMatchObject({ id: "b", time: "2027-06-07T00:41" });
  expect(meetingOptions({ ...concert, endsAt: undefined }, nearby, now, 0).after).toBeNull();
  expect(meetingOptions(concert, nearby, Date.parse(quiz.startsAt), 0).before).toBeNull();
});

it("matches one calendar occurrence locally without attendees, and rejects a moved occurrence", async () => {
  const { matchListingImport } = await import("@/lib/vibesListingImport");
  const approved = { ...quiz, url, sourceUrl: quiz.source.url, venue: { id: quiz.venueId, name: quiz.placeName, address: "London" } };
  const dates = [approved, { ...approved, id: "next", startsAt: "2027-06-13T18:45:00Z", url: url + "-next" }];
  const entry = ["BEGIN:VEVENT", "URL:" + quiz.source.url, "DTSTART;TZID=Europe/London:20270606T194500",
    "RECURRENCE-ID:20270606T184500Z", "ATTENDEE:mailto:private@example.org", "END:VEVENT"].join("\r\n");
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  expect(matchListingImport(quiz.source.url, dates)).toEqual(dates);
  expect(matchListingImport(entry, dates)).toEqual([approved]);
  expect(matchListingImport(entry.replace("URL:" + quiz.source.url, "UID:" + quiz.id + "@pubmaxxing.com"), dates)).toEqual([approved]);
  expect(matchListingImport(entry.replace("184500", "174500"), dates)).toEqual([]);
  expect(matchListingImport(entry.replace("BEGIN:VEVENT", "BEGIN:VEVENT\r\nCLASS:PRIVATE"), dates)).toEqual([]);
  expect(matchListingImport(entry.replace("194500", "204500"), dates)).toEqual([]);
  expect(matchListingImport("https://example.org/private.ics", dates)).toEqual([]);
  expect(matchListingImport(entry.replace("URL:" + quiz.source.url, "URL:"), dates)).toEqual([]);
  expect(matchListingImport(entry.replace("BEGIN:VEVENT", "BEGIN:VEVENT\r\nCLASS;LANGUAGE=en:PRIVATE"), dates)).toEqual([]);
  expect(matchListingImport(entry.replace("BEGIN:VEVENT", "BEGIN:VEVENT\r\nUID:other@pubmaxxing.com"), dates)).toEqual([]);
  expect(request).not.toHaveBeenCalled();
});

it("keeps token links, missing approval, unconfirmed times and expired dates out of search", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-06-06T12:00:00Z"));
  for (const change of [
    { publication: undefined }, { publication: "private" }, { publication: "draft" },
    { source: { ...quiz.source, url: "https://localhost/quiz" } }, { confidence: "listed" }, { confidence: "derived" },
    { kind: "deal" }, { startsAt: undefined, startsDate: "2027-06-06" }, { venueId: undefined },
    { venueId: "venue-unavailable" }, { startsAt: "2027-06-05T18:00:00Z", endsAt: undefined },
  ]) {
    rows.length = initial;
    rows.push({ ...quiz, ...change });
    const hidden = await listingPage.generateMetadata(props);
    expect(hidden.robots, JSON.stringify(change)).toMatchObject({ index: false });
    expect(JSON.stringify(hidden)).not.toContain(quiz.title);
  }
  rows.length = initial;
  const token = "a".repeat(32);
  rows.push({ ...quiz, id: token });
  expect(await listingPage.generateMetadata({ ...props, params: Promise.resolve({ listingId: token }) }))
    .toMatchObject({ robots: { index: false } });
  await memoryWhatsOnListingStore.replaceKind("quiz", [quiz], quiz.observedAt);
  const privateLink = { ...props, searchParams: Promise.resolve({ token: "private" }) };
  expect(await listingPage.generateMetadata(privateLink)).toMatchObject({ robots: { index: false } });
  const html = renderToStaticMarkup(await listingPage.default(props));
  expect(html).toContain("https://schema.org/EventScheduled");
  expect(html).toContain(url);
  await memoryWhatsOnListingStore.replaceKind("quiz", [{ ...quiz, startsAt: "2027-06-06T19:15:00Z" }], quiz.observedAt);
  const moved = await listingPage.generateMetadata(props);
  expect(moved.alternates?.canonical).toBe(url);
  expect(moved.description).toContain("20:15");
  const oldDate = { ...props, searchParams: Promise.resolve({ at: quiz.startsAt }) };
  expect(await listingPage.generateMetadata(oldDate)).toMatchObject({ robots: { index: false } });
  expect(renderToStaticMarkup(await listingPage.default(oldDate))).toContain("Check the new time");
});

it("requires a preview and a separate Plan action for the selected occurrence", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-06-06T12:00:00Z"));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await memoryWhatsOnListingStore.replaceKind("quiz", [quiz], quiz.observedAt);
  const host = document.createElement("div");
  const root = createRoot(host);
  document.body.append(host);
  const { default: TonightPage, metadata } = await import("@/app/tonight/page");
  const form = await TonightPage({ searchParams: Promise.resolve({ import: "1" }) });
  expect(metadata.robots).toMatchObject({ index: false });
  await act(async () => root.render(form));
  const input = host.querySelector("textarea")!;
  input.value = quiz.source.url;
  await act(async () => host.querySelector("form")!.requestSubmit());
  const link = host.querySelector("a");
  expect(link?.textContent, host.textContent ?? "").toBe("Use this event");
  expect(host.textContent).toContain("Sunday quiz at The Lamb");
  expect(input.value).toBe("");
  expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();
  const at = new URL(link!.href).searchParams.get("at")!;
  const page = await listingPage.default({ ...props, searchParams: Promise.resolve({ at }) });
  await act(async () => root.render(page));
  for (const box of host.querySelectorAll<HTMLInputElement>("input[type=checkbox]")) await act(async () => box.click());
  expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();
  const start = [...host.querySelectorAll("button")].find(button => button.textContent === "Plan this");
  await act(async () => start!.click());
  await act(async () => root.unmount());
  host.remove();
  const draft = readPlanDraftEnvelope(sessionStorage)?.draft;
  expect(draft?.stops).toHaveLength(3);
  expect(draft?.stops[1]?.venueId).toBe(quiz.venueId);
  expect(draft?.eventSchedule?.start).toBe(Date.parse(quiz.startsAt));
  expect(draft?.eventSchedule?.finish).toBe(Date.parse(quiz.endsAt));
  expect(draft?.title).toBe(quiz.title);
  const { planEndLabel, matchingEventEnd } = await import("@/lib/planWhen");
  const { startTime, stops } = draft!;
  const finish = matchingEventEnd(draft, startTime, stops);
  expect(planEndLabel(startTime, 3, 3, finish)).toMatch(/am, Mon 7 Jun$/);
  expect(matchingEventEnd(draft, "2027-06-07T19:00", stops)).toBeUndefined();
  expect(matchingEventEnd(draft, startTime, [...stops].reverse())).toBeUndefined();
  expect(planEndLabel(startTime, 1, null, null)).toBe("Finish not listed");
});
