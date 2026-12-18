export class NightArchitectError extends Error {
  constructor(message: string, readonly retryable = false, readonly code = "REQUEST_UNSUPPORTED") { super(message); }
}
