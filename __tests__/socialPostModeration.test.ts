import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";

import { checkSocialImage, SocialImageScreeningError } from "@/lib/socialPostModeration";

describe("Social image screening", () => {
  const photo = Buffer.from("jpeg");
  const apiKey = "test-key";
  const clearCategories = { sexual: false, "sexual/minors": false, "violence/graphic": false, "illicit/violent": false };

  it("sends only the image and accepts a different flagged category", async () => {
    const fetcher = async (url: RequestInfo | URL, init?: RequestInit) => {
      expect(url).toBe("https://api.openai.com/v1/moderations");
      const body = JSON.parse(String(init?.body));
      expect(body.model).toBe("omni-moderation-latest");
      expect(body.input).toEqual([
        { type: "image_url", image_url: { url: "data:image/jpeg;base64,anBlZw==" } },
      ]);
      return Response.json({ results: [{ flagged: true, categories: { ...clearCategories, violence: true } }] });
    };
    await expect(checkSocialImage(photo, { apiKey, fetcher })).resolves.toBeUndefined();
  });

  it.each(["sexual", "sexual/minors"])("refuses a photo flagged as %s", async (category) => {
    const fetcher = async () => Response.json({
      results: [{ categories: { ...clearCategories, [category]: true } }],
    });
    await expect(checkSocialImage(photo, { apiKey, fetcher })).rejects.toMatchObject({ code: "IMAGE_REFUSED" });
  });

  it.each(["violence/graphic", "illicit/violent"])("accepts a photo flagged only as %s", async (category) => {
    const fetcher = async () => Response.json({ results: [{ categories: { ...clearCategories, [category]: true } }] });
    await expect(checkSocialImage(photo, { apiKey, fetcher })).resolves.toBeUndefined();
  });

  it("refuses publication when the provider fails or its result is missing", async () => {
    for (const response of [new Response(null, { status: 503 }), Response.json({ results: [{ flagged: false }] }), Response.json({ results: [{ categories: { sexual: "invalid" } }] })]) {
      await expect(checkSocialImage(photo, { apiKey, fetcher: async () => response }))
        .rejects.toMatchObject({ code: "IMAGE_CHECK_UNAVAILABLE" });
    }
  });

  it("rejects a result without the minors decision", async () => {
    const fetcher = async () => Response.json({ results: [{ categories: { sexual: false } }] });
    await expect(checkSocialImage(photo, { apiKey, fetcher })).rejects.toMatchObject({ code: "IMAGE_CHECK_UNAVAILABLE" });
  });

  it.each(["sexual", "sexual/minors"])("rejects a malformed %s category", async (category) => {
    const fetcher = async () => Response.json({ results: [{ categories: { ...clearCategories, [category]: null } }] });
    await expect(checkSocialImage(photo, { apiKey, fetcher })).rejects.toMatchObject({ code: "IMAGE_CHECK_UNAVAILABLE" });
  });

  it("aborts a moderation request after its bounded timeout", async () => {
    const observedSignals: AbortSignal[] = [];
    const options: NonNullable<Parameters<typeof checkSocialImage>[1]> = {
      apiKey: "test-key",
      timeoutMs: 5,
      fetcher: (_url, init) => new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal as AbortSignal;
        observedSignals.push(signal);
        signal.addEventListener(
          "abort",
          () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
          { once: true },
        );
      }),
    };

    const outcome = await Promise.race([
      checkSocialImage(photo, options)
        .then(() => "approved", (error: unknown) =>
          error instanceof SocialImageScreeningError ? error.code : "failed"),
      new Promise<string>((resolve) => setTimeout(() => resolve("not_aborted"), 100)),
    ]);

    expect(outcome).toBe("IMAGE_CHECK_UNAVAILABLE");
    expect(observedSignals.at(0)?.aborted).toBe(true);
  });

  it.each([200, 500])("closes a stalled HTTP %i response", async (status) => {
    let closed: (() => void) | undefined;
    const responseClosed = new Promise<"closed">((resolve) => {
      closed = () => resolve("closed");
    });
    const server = createServer((_request, response) => {
      response.once("close", () => closed?.());
      response.writeHead(status, { "Content-Type": "application/json" });
      response.write('{"unfinished":');
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as AddressInfo;
    let receivedHeaders = false;
    let failureWatchdog: ReturnType<typeof setTimeout> | undefined;
    let closureWatchdog: ReturnType<typeof setTimeout> | undefined;
    let requestCancellation: {
      signal: AbortSignal | null | undefined;
      bodyCancelInvoked: boolean;
      response: Response;
    } | undefined;

    try {
      const options: NonNullable<Parameters<typeof checkSocialImage>[1]> = {
        apiKey: "test-key",
        timeoutMs: 500,
        fetcher: async (_url, init) => {
          const response = await fetch(`http://127.0.0.1:${address.port}/moderation`, init);
          receivedHeaders = true;
          if (status === 500) {
            const cancellation = { signal: init?.signal, bodyCancelInvoked: false, response };
            requestCancellation = cancellation;
            const body = response.body;
            if (body) {
              const originalCancel = body.cancel;
              body.cancel = function (this: ReadableStream<Uint8Array>, ...args: Parameters<typeof originalCancel>) {
                cancellation.bodyCancelInvoked = true;
                return Reflect.apply(originalCancel, this, args);
              };
            }
          }
          return response;
        },
      };
      const failure = await Promise.race([
        checkSocialImage(photo, options).then(
          () => "unexpected_approval",
          (error: unknown) => error,
        ),
        new Promise<"deadline_missed">((resolve) => {
          failureWatchdog = setTimeout(() => resolve("deadline_missed"), 2_000);
        }),
      ]);

      expect(receivedHeaders).toBe(true);
      expect(failure).toMatchObject({
        code: "IMAGE_CHECK_UNAVAILABLE",
      });
      const closure = await Promise.race([
        responseClosed,
        new Promise<"connection_retained">((resolve) => {
          closureWatchdog = setTimeout(() => resolve("connection_retained"), 2_000);
        }),
      ]);

      expect(closure).toBe("closed");
      if (status === 500) {
        // The unread error body is cancelled explicitly, not left to the deadline.
        expect(requestCancellation?.bodyCancelInvoked).toBe(true);
        expect(requestCancellation?.response.status).toBe(500);
      }
    } finally {
      clearTimeout(failureWatchdog);
      clearTimeout(closureWatchdog);
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });
});
