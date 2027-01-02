import type { OperatorVerificationState } from "@/lib/venueOperators";

export type BusinessPub = {
  venueId: string;
  name: string;
  area: string;
  state: OperatorVerificationState;
  /** When the pub sent what we check. */
  sentAt?: string;
  /** What the reviewer wrote for the owner when we said no. */
  reason?: string;
};
