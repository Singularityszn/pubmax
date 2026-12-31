// The personal line at the top of the morning brief. Pure: no fetch, no React,
// no clock of its own (the caller passes `now`), so the whole thing is unit
// testable with fixed dates.
//
// It says two things and nothing more: what time of day it is for the viewer,
// and what the sky is actually doing. The weather half reads the SAME verdict
// the Drink weather card renders (lib/drinkWeather.ts, via the WeatherBrief the
// route already composes) rather than re-deriving one, so the greeting can
// never disagree with the card beneath it.
//
// Honesty rules, matching the rest of the app:
//   - no snapshot, and the greeting falls back to a weather-free line. It
//     never invents a sky.
//   - a stale reading, or a grey evening the rules table has no verdict for,
//     keeps a weather-free headline and prints the reading's own facts (with
//     "Last reading" when stale) as the supporting line.
//   - the viewer's claimed handle is optional decoration; absent, the salutation
//     simply stands alone.
//
// No em dashes or en dashes anywhere (product-copy rule).

import { daySlot, type DaySlot } from "@/lib/daySlot";
import type { DrinkWeatherRuleId, VenueLens } from "@/lib/drinkWeather";
import type { WeatherBrief } from "@/lib/todayBrief";

// Re-exported so the surfaces that already read the day band from here keep
// their import. The boundaries themselves live in lib/daySlot.ts, which the
// drink-weather verdict reads too.
export type { DaySlot };

/** The four bands the copy is written for, in Europe/London wall-clock time. */

export type DayGreeting = {
  slot: DaySlot;
  /** "Good evening" or "Good evening, karan". */
  salutation: string;
  /** The hero line: time of day crossed with tonight's drink-weather lens. */
  headline: string;
  /** One supporting sentence: the date, plus the sky when we honestly have it. */
  support: string;
  /** True when the headline is carrying a real weather verdict. */
  weatherAware: boolean;
};

const SALUTATION: Record<DaySlot, string> = {
  morning: "Good morning",
  afternoon: "Good afternoon",
  evening: "Good evening",
  // "Good evening" reads wrong at 2am, and "good night" reads like a goodbye.
  night: "Hello",
};

// Headline per venue lens per slot. The lens is the drink-weather verdict's own
// classification, so "beer garden" here always means the rules table said so.
const HEADLINE: Record<VenueLens, Record<DaySlot, string>> = {
  "beer-garden": {
    morning: "Good weather for a beer garden.",
    afternoon: "Good weather for a beer garden.",
    evening: "Good weather for a beer garden.",
    night: "Still warm enough to sit outside.",
  },
  fireplace: {
    morning: "Better indoors today.",
    afternoon: "Better indoors today.",
    evening: "Better indoors tonight.",
    night: "Better indoors tonight.",
  },
  riverside: {
    morning: "Mild enough to sit by the river.",
    afternoon: "Mild enough to sit by the river.",
    evening: "Mild enough to sit by the river.",
    night: "Mild enough to sit by the river.",
  },
  any: {
    morning: "Plan your day out.",
    afternoon: "Plan your evening.",
    evening: "Plan your night out.",
    night: "Plan your night out.",
  },
};

type FireplaceRuleId = Extract<DrinkWeatherRuleId, "hard-rain" | "cold" | "winter-porter">;

const FIREPLACE_HEADLINE: Record<FireplaceRuleId, Record<DaySlot, string>> = {
  "hard-rain": {
    morning: "Rain likely. Pick somewhere indoors.",
    afternoon: "Rain likely. Pick somewhere indoors.",
    evening: "Rain likely tonight. Pick somewhere indoors.",
    night: "Rain likely. Pick somewhere indoors.",
  },
  cold: {
    morning: "Cold today. Pick somewhere warm.",
    afternoon: "Cold today. Pick somewhere warm.",
    evening: "Cold tonight. Pick somewhere warm.",
    night: "Cold tonight. Pick somewhere warm.",
  },
  "winter-porter": {
    morning: "Dark early today. Pick somewhere warm.",
    afternoon: "Dark early today. Pick somewhere warm.",
    evening: "Pick somewhere warm tonight.",
    night: "Pick somewhere warm tonight.",
  },
};

function weatherHeadline(weather: WeatherBrief, slot: DaySlot): string {
  if (weather.venueLens !== "fireplace") return HEADLINE[weather.venueLens][slot];
  if (
    weather.ruleId === "hard-rain" ||
    weather.ruleId === "cold" ||
    weather.ruleId === "winter-porter"
  ) {
    return FIREPLACE_HEADLINE[weather.ruleId][slot];
  }
  return HEADLINE.fireplace[slot];
}

// Used when there is no honest verdict to lean on. Says what the page is for
// instead of guessing at the sky.
const HEADLINE_NO_WEATHER: Record<DaySlot, string> = {
  morning: "Plan your day out.",
  afternoon: "Plan your evening.",
  evening: "Plan your night out.",
  night: "Plan your night out.",
};

const SUPPORT_NO_WEATHER = "What’s on, and your last train home.";

// ── Time-band copy used by the cards under the greeting ───────────────────
// These live here, next to `daySlot`, because they are the same vocabulary: a
// line that names a time of day has to name the viewer's, not the one the copy
// happened to be written in. Keeping them beside the greeting means the "no em
// dash" and honesty tests cover them too.

/** Tail for "The Tube …". Night says "right now": at 2am neither "tonight" nor
 *  "this morning" is what the viewer would call the hour they are in. */
export const TUBE_WHEN_LABEL: Record<DaySlot, string> = {
  morning: "this morning",
  afternoon: "this afternoon",
  evening: "tonight",
  night: "right now",
};

/** Handles are stored lower-case; render them as typed, trimmed, never padded. */
function displayName(name: string | null | undefined): string {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return "";
  // A handle long enough to wrap the salutation onto three lines is decoration
  // that has stopped decorating. Drop it rather than break the header rhythm.
  return trimmed.length <= 20 ? trimmed : "";
}

export function buildDayGreeting(input: {
  now: Date;
  /** The composed weather brief, or null when there is nothing honest to show. */
  weather: WeatherBrief | null;
  /** "Saturday 25 Jul" (London), already formatted by the route. */
  dateLabel: string;
  /** The viewer's claimed device handle, when they have one. */
  name?: string | null;
}): DayGreeting {
  const slot = daySlot(input.now);
  const who = displayName(input.name);
  const salutation = who ? `${SALUTATION[slot]}, ${who}` : SALUTATION[slot];
  const weather = input.weather;

  if (!weather) {
    return {
      slot,
      salutation,
      headline: HEADLINE_NO_WEATHER[slot],
      support: `${input.dateLabel}. ${SUPPORT_NO_WEATHER}`,
      weatherAware: false,
    };
  }

  const support = `${input.dateLabel}. ${weather.factsLine}`;

  if (weather.stale || weather.ruleId === null) {
    return {
      slot,
      salutation,
      headline: HEADLINE_NO_WEATHER[slot],
      support,
      weatherAware: false,
    };
  }

  return {
    slot,
    salutation,
    headline: weatherHeadline(weather, slot),
    support,
    weatherAware: true,
  };
}
