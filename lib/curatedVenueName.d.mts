export function cleanVenueName(name: unknown, id?: string): string;
export function reviewedVenueAddressInputs(): string;
export function reviewedVenueAddress<T>(address: T, id?: string, sourceName?: unknown): T | string;
export function curatedVenueNameErrors(row: { id?: string; name?: unknown; sourceName?: unknown }): string[];
