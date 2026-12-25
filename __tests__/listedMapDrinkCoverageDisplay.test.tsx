// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DrinkCoverage from "@/components/map/DrinkCoverage";
import { clearSurfaceCache } from "@/lib/surfaceDataCache";
beforeEach(() => { clearSurfaceCache(); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-25T12:00:00Z")); });
const mounted: Array<ReturnType<typeof createRoot>> = [];
afterEach(async () => { for (const root of mounted.splice(0)) await act(async () => root.unmount()); document.body.innerHTML = ""; vi.unstubAllGlobals(); vi.restoreAllMocks(); });
async function mount(category: "coffee" | "alcohol-free") {
  const target = document.createElement("div");
  document.body.append(target);
  const root = createRoot(target);
  mounted.push(root);
  await act(async () => { root.render(<DrinkCoverage category={category} coverage={{ count: 0, total: 2, status: "ready", greyPubIds: ["pub-1", "pub-2"] }} />); });
  return target;
}
it("reports a failed listed read without inventing zero", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  const target = await mount("alcohol-free");
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(target.textContent).toContain("Listed menu coverage could not be read.");
  });
  expect(target.textContent).not.toContain("0 loaded pubs have a listed");
});
