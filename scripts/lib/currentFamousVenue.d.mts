export function isCurrentFamousVenue(row: unknown, now: Date | number): boolean;
export function canonicalFamousRows<T extends { id: string }>(rows: T[], aliases: Record<string, string>): T[];
