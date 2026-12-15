import { cleanNoise, type Noise } from "@/lib/visitReports";

export const NOISE_LABELS: Record<Noise, string> = {
  "easy-to-talk": "Easy to talk",
  loud: "Loud",
  "had-to-shout": "Had to shout",
};

export const NOISE_NOTE_MINUTES = 30;
export const NOISE_NOTE_PREFIX = "#talk.";

export function noiseNotePath(venueId: string, noise: Noise, now: number): string {
  return `/pubs/${encodeURIComponent(venueId)}${NOISE_NOTE_PREFIX}${venueId}.${noise}.${now}`;
}

export function readNoiseNote(hash: string, venueId: string, now: number) {
  const prefix = `${NOISE_NOTE_PREFIX}${venueId}.`;
  if (!hash.startsWith(prefix)) return null;
  const match = /^([a-z-]+)\.(\d{13})$/.exec(hash.slice(prefix.length));
  const noise = cleanNoise(match?.[1]);
  if (!match || !noise) return null;
  const reported = Number(match[2]);
  const expires = reported + NOISE_NOTE_MINUTES * 60_000;
  return reported <= now && now < expires ? { noise, reported, expires } : null;
}
