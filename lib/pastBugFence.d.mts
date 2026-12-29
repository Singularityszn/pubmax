export function suppressionErrors(suppressions: Record<string, Record<string, { count: number }>>): string[];
export function ratchetErrors(before: Record<string, number>, after: Record<string, number>, renamed?: Record<string, string>): string[];
