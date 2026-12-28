import { ICON_SIZE } from "@/lib/iconScale";
import { Info } from "lucide-react";
import { useRef } from "react";

import { Button } from "@/components/ui/button";
import { POINTS_COPY } from "@/lib/points";

/** What moves you up, in one tap from the title. */
export default function BoardInfo({ dated }: { dated: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => dialog.current?.close();
  return (
    <>
      <button type="button" className="podiumInfo" aria-label="How the ranking works" aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}>
        <Info size={ICON_SIZE.control} />
      </button>
      <dialog ref={dialog} className="badgeDialog boardInfo" aria-labelledby="board-info-title"
        onClick={event => { if (event.target === event.currentTarget) close(); }}>
        <div>
          <span className="podiumFace" aria-hidden="true" />
          <h2 id="board-info-title">Prices count. Pints don’t.</h2>
          <p>Log a pub price and you climb. Another round at the same pub that day adds no price points.</p>
          <p>{dated
            ? "Week and Month count points from public prices. Week starts on Monday. All time counts every point you’ve earned."
            : "The board counts every point you’ve earned."}</p>
          <p>Same points, same place. Only mates who follow each other see each other here.</p>
          <details className="boardInfoRules">
            <summary>Every way to earn</summary>
            <ul>{POINTS_COPY.how.map(rule => <li key={rule}>{rule}</li>)}</ul>
          </details>
          <Button type="button" variant="inverse" size="large" shape="pill" onClick={close}>Got it</Button>
        </div>
      </dialog>
    </>
  );
}
