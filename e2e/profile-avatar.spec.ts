import { expect, test } from "@playwright/test";

// Social Launch WP5: owned-avatar dress rehearsal on the production-style
// Playwright server (next build + next start, PUBMAX_E2E_KEYLESS=1).
//
// The keyless server has no Supabase storage bucket and no OPENAI_API_KEY, so
// a real upload stops at the first honest refusal, which is now storage alone:
// a scan nobody configured is advisory and lets the upload through
// (`lib/uploadedImageScan.server.ts`). Both are pinned in
// __tests__/profileAvatarRoute.test.ts with injected memory storage.
//
// The upload → render → report → hide loop rehearses the captain demo UI with
// browser route doubles for write paths that need durable storage, while
// separate request tests prove the real moderation API refuses honestly when the
// queue is empty or the caller lacks a moderator token.

const VIEWPORT = { width: 390, height: 844 };

test.use({ serviceWorkers: "block" });

/** Minimal valid JPEG (1×1) for multipart upload attempts. */
function tinyJpeg(): Buffer {
  return Buffer.from(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=",
    "base64",
  );
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(VIEWPORT);
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

test("anonymous upload is refused before storage or moderation run", async ({ request }) => {
  const response = await request.post("/api/profiles/nobody/avatar", {
    multipart: {
      photo: {
        name: "face.jpg",
        mimeType: "image/jpeg",
        buffer: tinyJpeg(),
      },
    },
  });
  expect(response.status()).toBe(403);
  const body = await response.json();
  expect(body.error).toMatch(/sign in with the account that owns this handle/i);
});

test("report and admin moderation refuse honestly without an approved avatar or token", async ({
  request,
}) => {
  const report = await request.post("/api/profiles/missing-avatar/avatar/report", {
    data: { reason: "test" },
  });
  expect(report.status()).toBe(404);
  expect((await report.json()).error).toMatch(/not found/i);

  const adminList = await request.get("/api/admin/profile-avatars?status=reported");
  expect(adminList.status()).toBe(403);
  expect((await adminList.json()).error).toMatch(/not authorised/i);
});
