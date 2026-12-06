import { isDeletedUserHandle } from "@/lib/deletedUser";

type Contribution = { handle: string; paidPence: number; sharePence: number };
type Transfer = { from: string; to: string; amountPence: number };

export function roundTransfers(people: readonly Contribution[]): { transfers: Transfer[]; leftOut: boolean } {
  const balances = people.map(({ handle, paidPence, sharePence }) => ({ handle, net: paidPence - sharePence }));
  const leftOut = balances.some(person => isDeletedUserHandle(person.handle) && person.net !== 0);
  const live = balances.filter(person => !isDeletedUserHandle(person.handle));
  const recipients = live.filter(person => person.net > 0);
  const transfers: Transfer[] = [];
  let nextRecipient = 0;
  for (const payer of live) {
    while (payer.net < 0) {
      const recipient = recipients[nextRecipient];
      if (!recipient) {
        if (leftOut) break;
        throw new Error("Round shares do not balance");
      }
      const amountPence = Math.min(-payer.net, recipient.net);
      transfers.push({ from: payer.handle, to: recipient.handle, amountPence });
      payer.net += amountPence;
      recipient.net -= amountPence;
      if (recipient.net === 0) nextRecipient++;
    }
  }
  return { transfers, leftOut };
}

// A preset amount or reference could be for a different round.
export function paymentProfileLink(input: string): string | null {
  const match = /^https:\/\/(monzo\.me|revolut\.me)\/([a-z0-9][a-z0-9._-]*)\/?$/i.exec(input.trim());
  return match ? `https://${match[1]!.toLowerCase()}/${match[2]}` : null;
}
