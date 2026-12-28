import "server-only";

import { log } from "@/lib/log";
import { operatorServiceDay } from "@/lib/operatorFacts";
import { PUB_PUBLISHED_NOTE, toOperatorProposalDTO, type OperatorProposalDTO, type OperatorProposalFields, type OperatorProposalStatus } from "@/lib/operatorProposals";
import { operatorProposalsStore } from "@/lib/operatorProposalsStore";

/**
 * Keep what the pub sent. Its own dated deal then goes out through the same accept a moderator makes.
 * A deal that does not publish stays in review.
 */
export async function createOperatorProposal(fields: OperatorProposalFields, publish: boolean): Promise<OperatorProposalDTO> {
  const store = operatorProposalsStore();
  const proposal = await store.create(fields);
  if (!publish) return proposal;
  try {
    const decided = await store.decide(proposal.id, "accepted", PUB_PUBLISHED_NOTE);
    if (decided.outcome === "accepted") return toOperatorProposalDTO(decided.proposal);
  } catch (err) {
    log("error", "operator_proposals.publish_failed", {
      route: "POST /api/operator-proposals",
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return proposal;
}

export async function reviewProposals(status: OperatorProposalStatus) {
  const store = operatorProposalsStore();
  const [live, queue] = await Promise.all([
    status === "pending" ? store.listPublishedDeals(operatorServiceDay(Date.now())) : [],
    store.listForReview(status),
  ]);
  return [...live, ...queue];
}
