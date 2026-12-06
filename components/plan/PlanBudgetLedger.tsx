import { planBudgetLedger, type PlanBudgetLedgerStop } from "@/lib/planBudgetCrawl";

import "./planBudgetLedger.css";

export default function PlanBudgetLedger({
  stops,
  limitPence,
}: {
  stops: readonly PlanBudgetLedgerStop[];
  limitPence: number;
}) {
  if (stops.length === 0) return null;
  const ledger = planBudgetLedger(stops, limitPence);
  return (
    <section className="planBudgetLedger" aria-labelledby="plan-budget-ledger-title" data-fits={ledger.fits ?? undefined}>
      <h2 id="plan-budget-ledger-title" className="planBudgetLedger__title">
        Your {ledger.limit} crawl{ledger.allPintServingsKnown ? ", one pint a stop" : ""}
      </h2>
      <p className="planBudgetLedger__summary" role="status">{ledger.summary}</p>
    </section>
  );
}
