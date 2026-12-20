// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { submitIndexNow } from "../scripts/indexnow";

afterEach(() => vi.unstubAllGlobals());

it("validates the whole list before sending anything to IndexNow", async () => {
  const post = vi.fn();
  vi.stubGlobal("fetch", post);
  const valid = "https://pubmaxxing.com/map";
  for (const invalid of [
    "https://pubmaxxing.com.example.org/",
    "https://pubmaxxing.com@bad.example/",
    "http://pubmaxxing.com/",
    "https://pubmaxxing.com:443/",
    valid + "/..",
    valid + "?token=private",
  ]) {
    await expect(submitIndexNow([valid, invalid, "--send"])).rejects.toThrow();
  }
  expect(await submitIndexNow([valid, valid])).toEqual({ pages: 1, submitted: 0 });
  expect(post).not.toHaveBeenCalled();
});

it("submits only unique sitemap pages to the fixed endpoint and reports refusals", async () => {
  const home = "https://pubmaxxing.com";
  const url = `${home}/pint-index`;
  const xml = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
    <url><loc>${home}</loc></url>
    <url><loc>${home}/</loc></url>
    <url><loc>${url}</loc></url>
  </urlset>`;
  const post = vi.fn()
    .mockResolvedValueOnce(new Response(xml))
    .mockResolvedValueOnce(new Response(null, { status: 202 }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }));
  vi.stubGlobal("fetch", post);
  await expect(submitIndexNow(["--sitemap", "--send"])).resolves.toEqual({ pages: 2, submitted: 2 });
  const [target, request] = post.mock.calls[1]!;
  expect(target).toBe("https://api.indexnow.org/indexnow");
  expect(request).toMatchObject({ method: "POST", redirect: "error" });
  expect(JSON.parse(request.body)).toMatchObject({ host: "pubmaxxing.com", urlList: [`${home}/`, url] });
  await expect(submitIndexNow([url, "--send"])).rejects.toThrow("429");
});
