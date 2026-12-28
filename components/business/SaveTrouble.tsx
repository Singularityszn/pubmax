import type { Saving } from "@/components/business/stockLoop";
import { Button } from "@/components/ui/button";

/** What to do about a save that failed. It stays with its line or order until the person chooses. */
export default function SaveTrouble({ saving, onAgain, onLeave }: { saving: Saving; onAgain: () => void; onLeave: () => void }) {
  if (saving.out && saving.again) return <p className="businessTrouble" role="status">Sending it again…</p>;
  if (!saving.trouble) return null;
  return (
    <div className="businessTrouble">
      <p role="alert">{saving.trouble.message}</p>
      {saving.trouble.again ? <Button shape="pill" type="button" variant="secondary" onClick={onAgain}>Try again</Button> : null}
      <button type="button" className="businessLink" onClick={onLeave}>{saving.trouble.again ? "Leave it" : "OK"}</button>
    </div>
  );
}
