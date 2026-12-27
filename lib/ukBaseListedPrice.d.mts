export type ListedPint = [pence: number, observedAt: string] | [pence: number, observedAt: string, serving: "pint"];
export function encodeUkBaseListedPint(pence: number, observedAt: string): ListedPint;
export function isUkBaseListedPint(value: unknown): value is ListedPint;
type PackedListedPint = [pence: number, day: number] | [pence: number, day: number, serving: "pint"];
export function packUkBaseListedPints(pints: Record<string, ListedPint>): { listedDays: string[]; listedPints: Record<string, PackedListedPint> };
export function readUkBaseListedPint(value: unknown, listedDays: unknown): ListedPint | null;
export function unpackUkBaseListedPints(body: { listedDays?: unknown; listedPints?: unknown }): unknown;
export function ukBaseListedPintsMatchShard(pints: unknown, rows: readonly unknown[]): boolean;
