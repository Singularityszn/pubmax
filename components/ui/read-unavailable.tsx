"use client";

import type { MouseEvent } from "react";

import { Button } from "./button";
import EmptyState from "./empty-state";

export default function ReadUnavailable({
  subject,
  onRetry,
  pending = false,
  retryLabel = "Retry",
}: {
  subject: string;
  onRetry: (event: MouseEvent<HTMLButtonElement>) => void;
  pending?: boolean;
  retryLabel?: string;
}) {
  return (
    <EmptyState
      title={`Couldn't load ${subject}.`}
      action={<Button type="button" variant="secondary" disabled={pending} aria-busy={pending} onClick={onRetry}>{retryLabel}</Button>}
    />
  );
}
