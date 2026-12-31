export type CrawlJoinState = "none" | "pending" | "declined";

export default function CrawlJoinAction({
  state, acceptsRequests, busy, label = "Ask to join", onRequest, onCancel,
}: {
  state: CrawlJoinState;
  acceptsRequests?: boolean;
  busy: boolean;
  label?: string;
  onRequest: () => void;
  onCancel?: () => void;
}) {
  if (state !== "none") {
    return (
      <div className="crews__admission">
        <span className="crews__status" role="status">{state === "pending" ? "Pending" : "Declined"}</span>
        {state === "pending" && onCancel ? (
          <button className="crews__button" type="button" disabled={busy} onClick={onCancel}>Cancel request</button>
        ) : null}
      </div>
    );
  }
  if (acceptsRequests === false) return <p className="crews__muted" role="status">This crawl isn&rsquo;t taking requests.</p>;
  return (
    <div className="crews__admission">
      <button className="crews__button crews__button--primary" type="button" disabled={busy} onClick={onRequest}>
        {busy ? "Sending…" : label}
      </button>
    </div>
  );
}
