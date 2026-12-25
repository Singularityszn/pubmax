import type { Page } from "@playwright/test";

import { AUTH_STORAGE_KEY } from "./authDoubles";

/** Seeds an opaque signed-in session before the page loads. It opens no page and mocks no route. */
export async function seedSignedInSession(page: Page, account: { userId: string; email: string }): Promise<void> {
  await page.addInitScript(({ authStorageKey, userId, email }) => {
    window.localStorage.setItem(
      authStorageKey,
      JSON.stringify({
        access_token: "pubmaxx-e2e-access-token",
        refresh_token: "pubmaxx-e2e-refresh-token",
        expires_at: Math.floor(Date.now() / 1000) + 86_400,
        expires_in: 86_400,
        token_type: "bearer",
        user: {
          id: userId,
          aud: "authenticated",
          role: "authenticated",
          email,
          app_metadata: {},
          user_metadata: {},
          created_at: "2026-07-29T00:00:00.000Z",
        },
      }),
    );
  }, { authStorageKey: AUTH_STORAGE_KEY, ...account });
}
