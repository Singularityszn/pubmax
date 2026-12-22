// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Next's Link needs the app router to follow a press, so this one only reports it.
vi.mock("next/link", () => ({
  default: ({ onNavigate, href, className, children }: ComponentProps<"a"> & { onNavigate: (event: { preventDefault: () => void }) => void }) =>
    <a href={href} className={className} onClick={(event) => { event.preventDefault(); onNavigate(event); }}>{children}</a>,
}));
import CitySuggestBanner from "@/components/map/CitySuggestBanner";
import { readPreferredCity } from "@/lib/cityPreference";

const getCurrentPosition = vi.fn();
const onLocationFound = vi.fn();
const leaveMap = vi.fn(() => true);
let host: HTMLDivElement;
let root: Root;

async function tapNearMe(answer: { at: [number, number] } | { code: number }) {
  getCurrentPosition.mockImplementation((found: PositionCallback, failed: PositionErrorCallback) => {
    if ("at" in answer) found({ coords: { latitude: answer.at[0], longitude: answer.at[1] } } as GeolocationPosition);
    else failed({ code: answer.code } as GeolocationPositionError);
  });
  await act(async () => root.render(<CitySuggestBanner cityId="london" leaveMap={leaveMap} onLocationFound={onLocationFound} />));
  await act(async () => host.querySelector<HTMLButtonElement>(".citySuggestBannerSwitch")!.click());
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("navigator", { userAgent: "test", geolocation: { getCurrentPosition } });
  window.history.replaceState(null, "", "/map");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("gives a reader outside our cities to the map and puts no point in a link", async () => {
  await tapNearMe({ at: [57.47782, -4.22471] });
  expect(onLocationFound).toHaveBeenCalledWith({ lat: 57.47782, lng: -4.22471 });
  expect(host.querySelector("a")).toBeNull();
});

it("offers the city map to a reader near another of our cities", async () => {
  await tapNearMe({ at: [53.79965, -1.54912] });
  const switchMap = host.querySelector("a")!;
  expect(switchMap.getAttribute("href")).toBe("/map/leeds");
  await act(async () => switchMap.click());
  expect(leaveMap).toHaveBeenCalledExactlyOnceWith("Leeds", expect.any(Function));
  expect(readPreferredCity()).toBeNull();
  expect(onLocationFound).not.toHaveBeenCalled();
});

it.each([
  ["refused", { code: 1 }, "Location access was denied"],
  ["slow", { code: 3 }, "could not get your location in time"],
  ["outside the UK", { at: [48.85837, 2.29448] as [number, number] }, "outside the UK"],
])("says why when the location is %s and lets the reader try again", async (_, answer, words) => {
  await tapNearMe(answer);
  expect(host.textContent).toContain(words);
  expect(host.querySelector(".citySuggestBannerSwitch")?.textContent).toBe("Try again");
  expect(onLocationFound).not.toHaveBeenCalled();
});
