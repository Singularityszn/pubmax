import { useEffect } from "react";
import type { FairPintDrawn } from "@/lib/fairPint";
import FairPintStops, { listedFairPintStops } from "./FairPintStops";
import { Button } from "@/components/ui/button";

export default function FairPintResultFallback({ last, onBack, onLineReady }: { last: FairPintDrawn; onBack: () => void; onLineReady: (operationKey: string) => void }) {
  useEffect(() => { onLineReady(last.generated.operationKey); }, [last.generated.operationKey, onLineReady]);
  return (
    <section className="fairPintCard fairPintResult fairPintResultFallback" aria-label="Your route">
      <h2>Your route</h2>
      <p role="alert">Couldn&apos;t load the plan. Your route is safe.</p>
      <FairPintStops stops={listedFairPintStops(last.generated.stops)} />
      {last.generated.planningConfidence.warnings.map((warning) => <p key={warning}>{warning}</p>)}
      <Button onClick={() => window.location.reload()}>Reload the map</Button>
      <Button variant="ghost" onClick={onBack}>Back</Button>
    </section>
  );
}
