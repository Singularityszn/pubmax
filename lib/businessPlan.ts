/**
 * The plan of every pub we confirm. Nobody is charged yet, so each one has the whole of Pro. We store no plan and no end
 * date for a pub, so every screen says the same `note` and none names a date.
 */
export const PRO_PLAN = { name: "Pro", monthly: 9, note: "Your first month is free. We ask before we charge you." } as const;
