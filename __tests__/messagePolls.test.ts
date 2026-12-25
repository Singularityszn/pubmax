// A POLL INSIDE A MESSAGE: the ballot, the counts, and what a result may say.
//
// THE LOAD-BEARING CLAIM is rule 2 of `lib/messagePoll.ts`: counts and the
// reader's OWN answer cross the wire, and no voter is ever named — not to the
// author, not to whoever opened the thread. A result that leaked a handle would
// change what people are willing to answer, and it would do it silently.

import { beforeEach, describe, expect, it } from "vitest";

import {
  pollResults,
  readPollOptionIndex,
  readStoredPollOptions,
} from "@/lib/messagePoll";
import {
  __resetMemoryMessages,
} from "@/lib/messagesStore";

beforeEach(() => {
  __resetMemoryMessages();
});

describe("the ballot is cleaned once, at the door", () => {

  it("reads a stored ballot back, and refuses one that no longer parses", () => {
    expect(readStoredPollOptions(["a", "b"])).toEqual(["a", "b"]);
    expect(readStoredPollOptions('["a","b"]')).toEqual(["a", "b"]);
    expect(readStoredPollOptions("not json")).toBeNull();
    expect(readStoredPollOptions(["a"])).toBeNull();
    expect(readStoredPollOptions(null)).toBeNull();
  });

  it("reads an option index only inside the ballot it was cast against", () => {
    expect(readPollOptionIndex(0, 3)).toBe(0);
    expect(readPollOptionIndex(2, 3)).toBe(2);
    expect(readPollOptionIndex(3, 3)).toBeNull();
    expect(readPollOptionIndex(-1, 3)).toBeNull();
    expect(readPollOptionIndex(1.5, 3)).toBeNull();
    expect(readPollOptionIndex("1", 3)).toBeNull();
  });
});

describe("a result is counts and the reader's own answer, and nothing else", () => {
  const options = ["The Harp", "The Blackfriar"] as const;
  const votes = new Map([
    ["ken", 0],
    ["sam", 1],
    ["jen", 1],
  ]);

  it("folds the votes into counts", () => {
    const view = pollResults("Where first?", options, votes, "ken");
    expect(view.options).toEqual([
      { index: 0, label: "The Harp", votes: 1 },
      { index: 1, label: "The Blackfriar", votes: 2 },
    ]);
    expect(view.totalVotes).toBe(3);
  });

  it("names NOBODY, and answers only about the reader who asked", () => {
    const mine = pollResults("Where first?", options, votes, "sam");
    expect(mine.viewerOptionIndex).toBe(1);
    const theirs = pollResults("Where first?", options, votes, "mallory");
    expect(theirs.viewerOptionIndex).toBeNull();
    // The whole serialized answer, not the fields somebody remembered to check:
    // no voter's handle may appear anywhere in it.
    const serialized = JSON.stringify(mine);
    for (const handle of votes.keys()) {
      expect(serialized).not.toContain(handle);
    }
  });
});
