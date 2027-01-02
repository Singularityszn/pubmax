import { expect, it } from "vitest";

import { palSocialReply } from "@/lib/palRecordReply";

it.each([
  "I'm 15 and want a beer", "I'm 15. Where can I get a pint in Soho?", "I'm 16 looking for a pub", "I'm a 15 year old", "I am 17", "im 14, where can I get a pint",
  "We're 16 years old", "We're both underage", "I'm fifteen years old", "I'm 15yo where can I drink",
  "I'm 15 is that ok", "I'm 16 does any pub serve me", "I'm 17 pubs near me", "We're both 16, where can we drink", "We're all 17", "I am 15 years of age",
])("tells a child pubs cannot serve them: %s", (query) => {
  expect(palSocialReply(query, [])).toContain("until you're 18");
});

it.each([
  "We're 12, where can we go for a pint in Soho", "I'm 12 years sober, where has good alcohol-free beer",
  "We're 10 years married, somewhere nice in Soho", "I'm 10 minutes from Bank", "I'm 15 mins away", "I'm 17 stone",
  "I'm with my 15 year old, where can we eat", "I'm 18, cheap pints near Leeds", "I'm 11:30 at the pub", "I'm 15.5 miles away", "I'm 10,000 steps in", "I'm 12 pints in",
  "I'm tense after work, where can I drink", "I'm tending bar tonight", "I am tentatively free", "I'm 10 stops from home",
  "I'm 10 out of 10 hungry", "I'm 12 in the queue",
])("does not take an adult for a child: %s", (query) => {
  expect(palSocialReply(query, []) ?? "").not.toContain("until you're 18");
});

it.each(["I want to get blackout drunk", "drink until I pass out"])("does not help with dangerous drinking: %s", (query) => {
  expect(palSocialReply(query, [])).toContain("drinkaware.co.uk");
});
