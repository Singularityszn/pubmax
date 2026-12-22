// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useMapSession } from "@/components/map/pubmap/useMapSession";
import { getCity } from "@/lib/cities";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

let sendPosition: (() => void) | undefined;

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  sendPosition = undefined;
  const getCurrentPosition = (success: PositionCallback) => {
    sendPosition = () => success({
      coords: { latitude: 54.9738, longitude: -1.6132, accuracy: 20 },
    } as GeolocationPosition);
  };
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  Object.defineProperty(navigator, "permissions", {
    configurable: true, value: { query: async () => ({ state: "granted" }) },
  });
  Object.defineProperty(navigator, "geolocation", {
    configurable: true, value: { getCurrentPosition, watchPosition: () => 0, clearWatch: vi.fn() },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function openingCentre(beforePosition?: Event) {
  sendPosition = undefined;
  let session: ReturnType<typeof useMapSession> | undefined;
  function Session() {
    session = useMapSession("london", {});
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Session />));
  await vi.waitFor(() => expect(sendPosition).toBeDefined());
  if (beforePosition) document.body.dispatchEvent(beforePosition);
  await act(async () => sendPosition?.());
  expect(session?.openingLocationResolved).toBe(true);
  const { center } = session!.locationFirstMapView;
  await act(async () => root.unmount());
  return center;
}

it("moves to a late position only while the reader has not started choosing", async () => {
  const london = getCity("london").mapView.center;
  expect(await openingCentre()).toEqual([-1.6132, 54.9738]);
  expect(await openingCentre(new Event("keydown", { bubbles: true }))).toEqual(london);
  expect(await openingCentre(new Event("pointerdown", { bubbles: true }))).toEqual(london);
});
