export function isUkBaseListedPint(value: unknown): value is [pence: number, observedAt: string];
export function ukBaseListedPintsMatchShard(pints: unknown, rows: readonly unknown[]): boolean;
