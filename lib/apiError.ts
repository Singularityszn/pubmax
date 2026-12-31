type PublicApiError = {
  error: string;
  code: string;
  retryable: boolean;
  details?: Record<string, unknown>;
};

type PublicApiErrorOptions = {
  retryable?: boolean;
  details?: Record<string, unknown>;
  compatibilityFields?: Record<string, unknown>;
  headers?: HeadersInit;
};

// Shipped Heritage clients still read the nested error.
type HeritageError = { error: { code: string; message: string; status: number } };

function errorResponse(body: PublicApiError | HeritageError, status: number, init: ResponseInit): Response {
  const headers = new Headers(init.headers);
  if (!headers.has("Cache-Control")) headers.set("Cache-Control", "no-store");
  return Response.json(body, { ...init, status, headers });
}

export function publicApiError(
  error: string,
  code: string,
  status: number,
  options: PublicApiErrorOptions = {},
): Response {
  return errorResponse({
    ...options.compatibilityFields,
    error,
    code,
    retryable: options.retryable ?? false,
    ...(options.details ? { details: options.details } : {}),
  }, status, { headers: options.headers });
}

const statusCodes = new Map([
  [400, "INVALID_REQUEST"],
  [401, "UNAUTHENTICATED"],
  [403, "FORBIDDEN"],
  [404, "NOT_FOUND"],
  [405, "METHOD_NOT_ALLOWED"],
  [409, "CONFLICT"],
  [410, "GONE"],
  [413, "PAYLOAD_TOO_LARGE"],
  [422, "UNPROCESSABLE"],
  [429, "RATE_LIMITED"],
  [500, "INTERNAL_ERROR"],
  [502, "PROVIDER_UNAVAILABLE"],
  [503, "UNAVAILABLE"],
]);

export function publicApiErrorFromStatus(
  error: string,
  status: number,
  options: PublicApiErrorOptions = {},
): Response {
  return publicApiError(error, statusCodes.get(status) ?? "ERROR", status, {
    retryable: status === 429 || status >= 500,
    ...options,
  });
}

// A failed sign-in check must never tell a signed-in person they are signed out.
export function authUnavailableError(): Response {
  return publicApiError("We could not check your sign-in. Try again.", "AUTH_UNAVAILABLE", 503, { retryable: true });
}

export function apiError(code: string, message: string, status: number, init: ResponseInit = {}): Response {
  return errorResponse({ error: { code, message, status } }, status, init);
}
