import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { authedActionJson } from "@/lib/authedFetch";

type Review = { token: string; count: number } & (
  | { csv: string; withdrawn: number; ignored: number }
  | { subject: string; text: string; enabled: boolean; limited: boolean }
);
type Delivery = { sent: number; failed: number; skipped: number; next: string | null };

function subscribers(count: number) {
  return count === 1 ? "1 subscriber" : count + " subscribers";
}

function readRows(input: string) {
  const lines = input.replace(/^\uFEFF/, "").split(/\r?\n/).filter(line => line.trim());
  const tab = lines[0]?.includes("\t");
  return lines.flatMap((line, index) => {
    const matches = [...(line + ",").matchAll(/(?:"((?:[^"]|"")*)"|([^",]*)),/gy)];
    if (!tab && matches.map(m => m[0]).join("") !== line + ",") throw new Error("Check the quotes in your CSV.");
    const cells = (tab ? line.split("\t") : matches.map(m => m[1]?.replaceAll('""', '"') ?? m[2]!)).map(cell => cell.trim());
    if (cells.length !== 4) throw new Error("Use four columns on each line.");
    if (!index && cells.join(",").toLowerCase() === "email,name,permission,source") return [];
    const [address, name, permission, source] = cells;
    return [{ address, name, permission, source }];
  });
}

function download(csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "subscribers.csv";
  link.click();
  URL.revokeObjectURL(url);
}

export function AccountAudience({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  return <details className="ph-no-capture" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Subscribers</summary>
    {open && <SubscriberList id={id} />}
  </details>;
}

async function requestList<T>(id: string, signal: AbortSignal, action: Record<string, unknown>) {
  const payload = JSON.stringify({ kind: "audience", id, action });
  if (new TextEncoder().encode(payload).length > 16_384) throw new Error("Import fewer rows at a time.");
  const { response, body } = await authedActionJson<T & { error?: string }>("/api/vibes/nights", {
    method: "POST", headers: { "content-type": "application/json" }, signal,
    body: payload,
  }, { requiresIdentity: true });
  if (!response.ok) throw new Error(body.error || "Could not update the list.");
  return body;
}

function SubscriberList({ id }: { id: string }) {
  const [input, setInput] = useState("");
  const [draft, setDraft] = useState("");
  const [count, setCount] = useState<number>();
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);

  async function run(type: "preview" | "import" | "previewSend" | "send" | "export") {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setReview(undefined);
    setNotice("");
    setError("");
    const post = <T,>(action: Record<string, unknown>) => requestList<T>(id, controller.signal, action);
    try {
      if (type === "send") {
        let sent = 0, failed = 0, skipped = 0;
        let token = review?.token;
        while (token) {
          const batch = await post<Delivery>({ type, draft, token });
          sent += batch.sent;
          failed += batch.failed;
          skipped += batch.skipped;
          token = batch.next ?? undefined;
          setNotice(`Sent ${sent} · Failed ${failed} · Skipped ${skipped}`);
        }
        setDraft("");
      } else if (type === "previewSend") {
        setReview(await post<Review>({ type, draft }));
      } else if (type === "preview" || type === "import") {
        const rows = readRows(input);
        if (!rows.length || rows.length > 100) throw new Error("Use 1 to 100 rows at a time.");
        if (type === "preview") {
          const preview = await post<Review>({ type, rows });
          setReview(preview);
        } else {
          setCount((await post<{ count: number }>({ type, rows, token: review?.token })).count);
          setInput("");
          setNotice("List updated.");
        }
      } else {
        const data = await post<{ count: number; csv?: string }>({ type });
        setCount(data.count);
        if (data.csv) download(data.csv);
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(type === "send"
        ? "Sending stopped. Some emails may already have gone out."
        : err instanceof Error ? err.message : "Could not reach your list.");
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    void requestList<{ count: number }>(id, controller.signal, { type: "status" }).then(
      data => { if (!controller.signal.aborted) setCount(data.count); },
      () => { if (!controller.signal.aborted) setError("Could not load your list. Close and reopen Subscribers to try again."); },
    ).finally(() => {
      if (request.current === controller) { request.current = null; setBusy(false); }
    });
    return () => { request.current?.abort(); request.current = null; };
  }, [id]);

  return <fieldset className="outingStack" disabled={busy} aria-busy={busy}>
    <p>Only add people who asked for newsletters. Guests and calendar followers stay off the list unless they sign up.</p>
    {count !== undefined && <div className="outingButtons">
      <p>{subscribers(count)} across your events</p>
      {count > 0 && <Button variant="secondary" onClick={() => run("export")}>Export CSV</Button>}
    </div>}
    <label>Paste CSV or spreadsheet rows
      <textarea rows={4} value={input} autoComplete="off" spellCheck={false}
        onChange={e => { setInput(e.target.value); setReview(undefined); }} />
    </label>
    <label>Or choose a CSV file
      <input type="file" accept=".csv,text/csv" onChange={async event => {
        const file = event.target.files?.[0];
        if (!file) return;
        setReview(undefined);
        setInput("");
        setError("");
        event.target.value = "";
        if (file.size > 16384) { setError("Choose a CSV file under 16 KB."); return; }
        setBusy(true);
        try { setInput(await file.text()); }
        catch { setError("Could not read the CSV file."); }
        finally { setBusy(false); }
      }} />
    </label>
    <p>Use email, name, permission (subscribed or withdrawn) and sign-up source. Opt-outs stay off your list.</p>
    <Button variant="secondary" disabled={!input.trim()} onClick={() => run("preview")}>Preview list</Button>
    {review && "csv" in review && <>
      <p>{subscribers(review.count)} after import · {review.withdrawn} opt-outs · {review.ignored} rows ignored</p>
      <pre>{review.csv}</pre>
      <Button onClick={() => run("import")}>Confirm import</Button>
    </>}
    {!!count && <>
      <label>Newsletter draft<textarea rows={4} value={draft} maxLength={1000}
        onChange={e => { setDraft(e.target.value); setReview(undefined); }} /></label>
      <Button variant="secondary" disabled={!draft.trim()} onClick={() => run("previewSend")}>Preview newsletter</Button>
      {review && "subject" in review && <>
        <h3>{review.subject}</h3>
        <pre className="outingNewsletter">{review.text}</pre>
        <p>Each email includes a private unsubscribe link.</p>
        {review.enabled && review.count > 0
          ? <Button onClick={() => run("send")}>Confirm send to {subscribers(review.count)}</Button>
          : <p>{review.limited ? "You can send one newsletter every 24 hours." : "Sending is unavailable."}</p>}
      </>}
    </>}
    {busy && <p role="status">Keep this list open until the request finishes.</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </fieldset>;
}
