let last = 0;

/**
 * A moment on this device: the clock, and a later number for each call, also for two calls in one millisecond.
 * So one thing was asked for after another arrived, or it was not. The two never tie.
 */
export function moment(): number {
  last = Math.max(Date.now(), last + 1);
  return last;
}
