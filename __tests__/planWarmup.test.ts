import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { loadConciergeVenuesMock, loadBaselineWhatsOnMock } = vi.hoisted(() => ({
	loadConciergeVenuesMock: vi.fn(async () => []),
	loadBaselineWhatsOnMock: vi.fn(async () => []),
}));

vi.mock("@/lib/concierge/venues.server", () => ({
	loadConciergeVenues: loadConciergeVenuesMock,
}));
vi.mock("@/lib/planGeneration.server", () => ({
	loadPlanGenerationBaselineWhatsOn: loadBaselineWhatsOnMock,
}));

import { __resetPlanWarmup, warmPlanGeneration } from "@/lib/planWarmup.server";

// GET /api/plans/generate is an unauthenticated, unrate-limited warmup ping.
// The latch must collapse repeat hits into one store read per TTL window.
describe("warmPlanGeneration", () => {
	beforeEach(() => {
		__resetPlanWarmup();
		loadConciergeVenuesMock.mockClear();
		loadBaselineWhatsOnMock.mockClear();
		loadBaselineWhatsOnMock.mockResolvedValue([]);
	});

	it("skips the store read inside the TTL window and reruns after it", async () => {
		const clock = vi.spyOn(Date, "now").mockReturnValue(1_000);
		try {
			await warmPlanGeneration("london");
			await warmPlanGeneration("london");
			expect(loadBaselineWhatsOnMock).toHaveBeenCalledTimes(1);

			clock.mockReturnValue(1_000 + 60_001);
			await warmPlanGeneration("london");
			expect(loadBaselineWhatsOnMock).toHaveBeenCalledTimes(2);
		} finally {
			clock.mockRestore();
		}
	});
});
