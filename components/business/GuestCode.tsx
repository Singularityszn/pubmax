"use client";

import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { PUB_REWARD_LABELS, visitCount, type PubCodeResult } from "@/lib/pubRewards";

const FAILED = "We could not check that code. Try again.";

function said(result: PubCodeResult): string {
  switch (result.outcome) {
    case "reward": return `Give them a ${PUB_REWARD_LABELS[result.kind]}. They have ${visitCount(result.visits)} left.`;
    case "visit": return `Visit counted. They have ${visitCount(result.visits)}.`;
    case "already": return `Already counted today. They have ${visitCount(result.visits)}.`;
    case "no_reward": return `Not enough visits for that. They have ${visitCount(result.visits)}.`;
  }
}

/** One box for every code a guest shows. A phone camera opens this page with the code already in it. */
export default function GuestCode({ scanned }: { scanned: string }) {
  const [code, setCode] = useState(scanned);
  // Kept until the code changes, so trying again after a lost answer reads the same answer.
  const attempt = useRef<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [answer, setAnswer] = useState<{ ok: boolean; text: string } | null>(null);

  async function check(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    attempt.current ??= crypto.randomUUID();
    setAnswer(null);
    try {
      const response = await authedActionFetch("/api/business/code", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, attempt: attempt.current }),
      }, { requiresIdentity: true });
      const body = await response.json().catch(() => ({})) as { result?: PubCodeResult };
      if (response.ok && body.result) {
        setAnswer({ ok: true, text: said(body.result) });
        setCode("");
        attempt.current = null;
        // The code is spent, so a reload must not offer it again.
        window.history.replaceState(null, "", window.location.pathname);
      } else setAnswer({ ok: false, text: errorMessageFrom(body, FAILED) });
    } catch {
      setAnswer({ ok: false, text: FAILED });
    }
    setSaving(false);
  }

  return (
    <form className="businessCode" onSubmit={(event) => void check(event)}>
      <label className="businessField">
        Guest code
        <input
          value={code}
          onChange={(event) => { setCode(event.target.value); attempt.current = null; }}
          required
          maxLength={8}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
        />
      </label>
      <Button shape="pill" type="submit" size="large" disabled={saving}>{saving ? "Checking…" : "Confirm"}</Button>
      <p role={answer && !answer.ok ? "alert" : "status"} data-ok={answer?.ok || undefined}>{answer?.text}</p>
    </form>
  );
}
