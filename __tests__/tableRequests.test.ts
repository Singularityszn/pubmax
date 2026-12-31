import { describe, expect, it } from "vitest";
import { tableRequestPartySizeInText } from "@/lib/tableRequestIntent";

// The pure leaf behind "Ask the pub for a table" (lib/tableRequests.ts): the
// one validator the form and the route share, and every word a request is
// sent in. The route's own proof is __tests__/tableRequestsRoute.test.ts.

import {
  TABLE_REQUEST_OPERATOR_FOOTER,
  tableRequestStart,
  tableRequestOperatorEmail,
  toOperatorTableRequest,
  validateTableRequest,
  type TableRequest,
} from "@/lib/tableRequests";

const NOW = Date.parse("2026-11-02T18:00:00.000Z");
const USER = "a1111111-1111-4111-8111-111111111111";

describe("tableRequestPartySizeInText", () => {
  const requests = [
    ["A table for 8 near Soho on Friday", 8],
    ["Where in Soho can 8 of us book a table on Friday?", 8],
    ["Can we get a table for eight?", 8],
    ["Reserve for a party of 10", 10],
    ["A booking for six on Friday", 6],
    ["A reservation for twenty", 20],
    ["A table for 6", 6],
    ["A table for 20", 20],
    ["Book a table for eight on 12/11", 8],
    ["Can eight people book a table on 12/11?", 8],
    ["Book a table for a group of eight on 12/11", 8],
    ["A table for 5", null],
    ["A table for 21", null],
    ["A table for twenty-one", null],
    ["A table for twenty one", null],
    ["Book a table for 6-8", null],
    ["Book a table for six or eight", null],
    ["Can 6-8 people book a table?", null],
    ["Can six to eight of us book a table?", null],
    ["Can thirty six people book a table?", null],
    ["Can one hundred and six of us book a table?", null],
    ["A table for 8.5", null],
    ["A table for 8.00", null],
    ["Book a table for 8.00 for ten people", 10],
    ["Can 8.00 people book a table for ten?", 10],
    ["Can 8:10 people book a table?", null],
    ["Book a table for 8:00 for ten people", 10],
    ["8 of us fancy a pint on Friday", null],
    ["A table at 8pm on Friday", null],
    ["Book a table under £8", null],
    ["Book a table for 8 pm", null],
    ["Book a table for eight pm", null],
    ["A table for 8+", null],
    ["A table for 8:30am", null],
    ["A table for eight a.m.", null],
    ["A table for a party of eight+", null],
    ["A table for a group of 8-", null],
    ["A table for eight–", null],
    ["A table for 8/", null],
    ["A table for 8+ or a table for ten", null],
    ["Book a table for eight p.m. for ten people", 10],
    ["Book a table for 8.30pm for ten people", 10],
    ["Book a table for eight o’clock", null],
    ["Book a table for six pm for eight people", 8],
    ["Book a table for 6 pm for 8 people", 8],
    ["Book a table for six o'clock for eight friends", 8],
    ["Can eight friends book a table?", 8],
    ["Can I book a table?", null],
    ["", null],
  ] as const;

  for (const [size, examples] of Map.groupBy(requests, ([, expected]) => expected)) {
    it(size === null ? "leaves absent, ambiguous or out-of-range sizes blank" : `recognises a party of ${size}`, () => {
      for (const [text] of examples) expect.soft(tableRequestPartySizeInText(text), text).toBe(size);
    });
  }
});

function body(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    venueId: "venue-crown",
    name: "  Sam <b>Jones</b> ",
    partySize: "8",
    date: "2026-11-14",
    time: "19:30",
    note: "",
    contact: { kind: "email", value: " Sam@Example.COM " },
    ...over,
  };
}

describe("validateTableRequest", () => {
  it("cleans and normalises a good request, binding the account from the session", () => {
    const result = validateTableRequest({ ...body(), requesterUserId: "someone-else" }, USER, NOW);
    expect(result).toEqual({
      ok: true,
      fields: {
        venueId: "venue-crown",
        requesterUserId: USER,
        name: "Sam bJones/b",
        partySize: 8,
        date: "2026-11-14",
        time: "19:30",
        note: null,
        contactKind: "email",
        contactValue: "sam@example.com",
      },
    });
  });

  // 21:00 in London: GMT in December, an hour ahead of UTC in July.
  it.each([
    ["2026-12-25", "2026-12-26", "2026-12-25T21:00:00Z"],
    ["2026-07-10", "2026-07-11", "2026-07-10T20:00:00Z"],
  ])("refuses a time that has gone on %s and starts the form on a day it can take", (today, tomorrow, iso) => {
    const now = Date.parse(iso);
    const ask = (over: Record<string, unknown>) => validateTableRequest(body(over), USER, now);
    expect(ask({ date: today, time: "12:00" })).toMatchObject({ ok: false, field: "time" });
    expect(ask({ date: today, time: "21:00" })).toMatchObject({ ok: false, field: "time" });
    expect(ask({ date: today, time: "21:15" }).ok).toBe(true);
    expect(ask({ date: tomorrow, time: "12:00" }).ok).toBe(true);
    expect(tableRequestStart(now)).toEqual({ date: tomorrow, time: "19:00" });
    expect(tableRequestStart(now - 3 * 60 * 60 * 1000)).toEqual({ date: today, time: "19:00" });
    expect(ask(tableRequestStart(now)).ok).toBe(true);
  });
});

describe("the words a request is sent in", () => {
  const request = {
    name: "Sam",
    partySize: 8,
    date: "2026-11-14",
    time: "19:30",
    note: "Birthday <script>",
    contactKind: "email" as const,
    contactValue: "sam@example.com",
  };

  it("names the pub, the crew, the day and the way to reply, and says nothing is paid", () => {
    const email = tableRequestOperatorEmail("The Crown & Anchor", request);
    expect(email.subject).toBe("Table for 8 at The Crown & Anchor, Saturday 14 November");
    expect(email.text).toContain("Sam would like a table for 8 on Saturday 14 November at 19:30.");
    expect(email.text).toContain("Reply by email to sam@example.com.");
    expect(email.text).toContain(TABLE_REQUEST_OPERATOR_FOOTER);
    expect(email.html).toContain("The Crown &amp; Anchor");
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;");
  });
});

describe("the operator's view of a request", () => {
  it("carries the name and the chosen contact, never the account id", () => {
    const stored: TableRequest = {
      id: "r1",
      revision: 0,
      venueId: "venue-crown",
      requesterUserId: USER,
      name: "Sam",
      partySize: 8,
      date: "2026-11-14",
      time: "19:30",
      note: null,
      contactKind: "phone",
      contactValue: "+447700900123",
      outcome: null, delivery: "emailed",
      createdAt: "2026-11-02T18:00:00.000Z",
      deliveredAt: "2026-11-02T18:00:01.000Z",
    };
    const view = toOperatorTableRequest(stored);
    expect(view).not.toHaveProperty("requesterUserId");
    expect(JSON.stringify(view)).not.toContain(USER);
    expect(view).toMatchObject({ name: "Sam", contactKind: "phone", contactValue: "+447700900123" });
  });
});
