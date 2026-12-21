import { beforeEach, describe, expect, it, vi } from "vitest";

import { photoFitMessage } from "@/lib/attachPhotos";
import { postCommunityContribution } from "@/lib/communityContributionClient";
import { FUNCTION_REQUEST_BODY_LIMIT_BYTES } from "@/lib/uploadBodyLimit";
import { jpegFile } from "@/__tests__/helpers/jpegFile";

const fitMomentPhoto = vi.hoisted(() => vi.fn());
vi.mock("@/lib/momentPhotoFit", () => ({ fitMomentPhoto }));

describe("community contribution client", () => {
  it.each([
    {
      payload: {
        venueId: "venue-1",
        drinkCategory: "beer" as const,
        priceGbp: 5.8,
      },
    },
    {
      payload: {
        kind: "venue-signal" as const,
        venueId: "venue-1",
        signalKey: "character" as const,
        signalValue: "rough" as const,
      },
    },
  ])("posts each observation with its captured account token", async ({ payload }) => {
    const request = vi.fn().mockResolvedValue(new Response("ok"));

    await postCommunityContribution(
      { userId: "user-a", accessToken: "token-a" },
      payload,
      undefined,
      request,
    );

    expect(request).toHaveBeenCalledWith(
      "/api/price-submit",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(payload),
        headers: expect.any(Headers),
      }),
    );
    const headers = new Headers(request.mock.calls[0]?.[1]?.headers);
    expect(headers.get("authorization")).toBe("Bearer token-a");
  });

  it("posts a priced pint as multipart when a photo is attached", async () => {
    const request = vi.fn().mockResolvedValue(new Response("ok"));
    const pintPhoto = jpegFile("pint.jpg");

    await postCommunityContribution(
      { userId: "user-a", accessToken: "token-a" },
      { venueId: "venue-1", drinkCategory: "beer", priceGbp: 5.8 },
      { pintPhoto },
      request,
    );

    const body = request.mock.calls[0]?.[1]?.body;
    expect(body).toBeInstanceOf(FormData);
    const form = body as FormData;
    expect(form.get("venueId")).toBe("venue-1");
    expect(form.get("drinkCategory")).toBe("beer");
    expect(form.get("priceGbp")).toBe("5.8");
    const sent = form.get("pint_photo") as File;
    expect(sent.name).toBe("pint.jpg");
    expect(new Uint8Array(await sent.arrayBuffer())).toEqual(new Uint8Array(await pintPhoto.arrayBuffer()));
  });

  describe("photos of a phone's own size", () => {
    const MB = 1024 * 1024;
    const photo = jpegFile;
    const post = (photos: { pintPhoto?: File; receiptPhoto?: File }, request: typeof fetch) => postCommunityContribution(
      { userId: "user-a", accessToken: "token-a" },
      { venueId: "venue-1", drinkCategory: "beer", priceGbp: 5.8 },
      photos,
      request,
    );
    beforeEach(() => {
      fitMomentPhoto.mockReset().mockImplementation(async (file: File, budget: number) =>
        ({ outcome: "fitted", file: photo(`smaller-${file.name}`, budget) }));
    });

    it.each([
      { bill: 8, pint: 0.5, names: ["smaller-bill.jpg", "pint.jpg"] },
      { bill: 3, pint: 3, names: ["smaller-bill.jpg", "smaller-pint.jpg"] },
      { bill: 3, pint: 1, names: ["bill.jpg", "pint.jpg"] },
    ])("sends a $bill MB bill and a $pint MB pint photo inside one request", async ({ bill, pint, names }) => {
      const request = vi.fn().mockResolvedValue(new Response("ok"));
      await post({ receiptPhoto: photo("bill.jpg", bill * MB), pintPhoto: photo("pint.jpg", pint * MB) }, request);
      const form = request.mock.calls[0]?.[1]?.body as FormData;
      const sent = ["receipt_photo", "pint_photo"].map((field) => form.get(field) as File);
      expect(sent.map(({ name }) => name)).toEqual(names);
      expect(sent[0]!.size + sent[1]!.size).toBeLessThan(FUNCTION_REQUEST_BODY_LIMIT_BYTES);
    });

    it("sends nothing and says why when a heavy photo does not open", async () => {
      fitMomentPhoto.mockResolvedValue({ outcome: "unreadable" });
      const request = vi.fn();
      const error = await post({ receiptPhoto: photo("bill.jpg", 8 * MB) }, request).catch((thrown: unknown) => thrown);
      expect(photoFitMessage(error, "")).toBe("Could not open that photo. Remove it, then choose another one.");
      expect(request).not.toHaveBeenCalled();
    });
  });
});
