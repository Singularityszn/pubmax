/**
 * Did the sign-in server itself refuse this refresh token? A limit, a timeout, or the page of a
 * gateway or a network login is not a refusal, so it says nothing about the session.
 */
export async function refusesRefreshToken(response: Response): Promise<boolean> {
  if (response.status < 400 || response.status >= 500 || response.status === 408 || response.status === 429) return false;
  const body: unknown = await response.clone().json().catch(() => null);
  if (!body || typeof body !== "object") return false;
  // GoTrue names the reason in `code`, and in one of the other three for a caller of an older version.
  const { code, error_code: legacy, error, msg } = body as Record<string, unknown>;
  return [code, legacy, error, msg].some((value) => typeof value === "string");
}
