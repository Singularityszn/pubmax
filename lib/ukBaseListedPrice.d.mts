export type ListedPint = [pence: number, observedAt: string] | [pence: number, observedAt: string, serving: "pint"];
export function encodeUkBaseListedPint(pence: number, observedAt: string): ListedPint;
export function isUkBaseListedPint(value: unknown): value is ListedPint;
export function ukBaseListedPintsMatchShard(pints: unknown, rows: readonly unknown[]): boolean;
