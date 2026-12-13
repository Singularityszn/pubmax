import { useState } from "react";
import type { VerifiedWorkAccessEvidence } from "@/lib/nearDesk";
import { checkWorkSession } from "@/lib/workSpotAccess";

export default function WorkSessionCheck({ evidence }: { evidence: VerifiedWorkAccessEvidence[] }) {
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  if (!evidence.some((fact) => fact.dayPassEndsAtLocal)) return null;

  const result = checkWorkSession(evidence, start, end);
  return (
    <details className="ndnSession">
      <summary>Check your stay</summary>
      <p>Enter your planned times in London.</p>
      <label>Arrive<input type="datetime-local" value={start} onChange={(event) => setStart(event.currentTarget.value)} /></label>
      <label>Leave<input type="datetime-local" value={end} onChange={(event) => setEnd(event.currentTarget.value)} /></label>
      <p role="status">
        {result === "incomplete" ? "Enter both times to check the day pass." : null}
        {result === "invalid" ? "Enter valid London times, with departure after arrival." : null}
        {result === "ends-after-access" ? "Your stay continues past the day pass end." : null}
        {result === "unknown" ? "The recorded day pass terms do not confirm that your stay is covered." : null}
      </p>
    </details>
  );
}
