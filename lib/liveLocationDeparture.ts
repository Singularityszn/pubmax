type StopLiveLocation = () => Promise<void>;

let stopOwned: StopLiveLocation | null = null;

/** The live-location module names its own stop when it loads. */
export function onLiveLocationDeparture(stop: StopLiveLocation): void {
  stopOwned = stop;
}

/**
 * Sharing lives only in that module's memory. When the module never loaded
 * there is nothing to stop, so sign-out never waits on a download.
 */
export async function stopLiveLocationBeforeAccountDeparture(): Promise<void> {
  await stopOwned?.();
}
