import type { RoundMemberDTO, RoundSpendDTO } from "@/lib/rounds";

type BuyingTurn = Pick<RoundSpendDTO, "id" | "payerHandle" | "recordedAt" | "totalPence">;

/** Callers assign a zero-based position after choosing who gets the first spare penny. */
export function equalSharePence(totalPence: number, people: number, position: number): number {
  return Math.floor(totalPence / people) + Number(position < totalPence % people);
}

export function splitRoundTab(members: readonly RoundMemberDTO[], spends: readonly BuyingTurn[]) {
  const roster = members.map(({ handle, joinedAt, departedAt }) => ({
    time: Date.parse(joinedAt),
    left: departedAt ? Date.parse(departedAt) : Number.POSITIVE_INFINITY,
    person: { handle, paidPence: 0, sharePence: 0, roundsBought: 0 },
  }));
  if (roster.some(member => !Number.isFinite(member.time) || Number.isNaN(member.left))) return null;
  roster.sort((a, b) => a.time - b.time || a.person.handle.localeCompare(b.person.handle, "en"));

  const turns = spends.map(spend => ({ spend, time: Date.parse(spend.recordedAt) }));
  turns.sort((a, b) => a.time - b.time || a.spend.id.localeCompare(b.spend.id, "en"));

  let totalPence = 0;
  let nextPenny = 0;
  for (const { spend, time } of turns) {
    const present = roster.filter(member => member.time <= time && time < member.left);
    const buyer = present.find(({ person }) => person.handle === spend.payerHandle);
    if (!buyer || !Number.isSafeInteger(spend.totalPence) || spend.totalPence <= 0) return null;

    totalPence += spend.totalPence;
    buyer.person.paidPence += spend.totalPence;
    buyer.person.roundsBought++;
    const remainder = spend.totalPence % present.length;
    // People can leave, so the turn carried over can be past the end of this group.
    nextPenny %= present.length;
    // Rotate the spare pennies so repeated rounds do not always cost the same person more.
    for (const [index, { person }] of present.entries()) {
      const position = (index - nextPenny + present.length) % present.length;
      person.sharePence += equalSharePence(spend.totalPence, present.length, position);
    }
    nextPenny = (nextPenny + remainder) % present.length;
  }
  return { totalPence, people: roster.map(member => member.person) };
}
