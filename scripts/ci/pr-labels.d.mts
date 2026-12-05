export type PrLabel = { name: string; color: string; description: string };
export type PrFile = { filename: string; additions?: number; deletions?: number };
export declare const SIZE_BANDS: { name: string; min: number; max: number; color: string }[];
export declare const LABELS: PrLabel[];
export declare function isGeneratedData(path: string): boolean;
export declare function sizeLabel(lines: number): string;
export declare function autoLabels(files: PrFile[]): string[];
export declare function labelChanges(current: string[], wanted: string[]): { add: string[]; remove: string[] };
export declare function revisionChanged(before: { head: string; base: string }, after: { head: string; base: string }): boolean;
