import { useId, useState } from "react";

import { NightSheet } from "@/components/plan/nightScreen";
import { FriendArea, PickFriends } from "@/components/profile/FriendFields";
import { Button } from "@/components/ui/button";
import { ChipChoice } from "@/components/ui/chip";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { compositeActionSignal, signedInActionFetch } from "@/lib/authedFetch";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import {
  AVAILABILITY_PATH, FREE_WHEN, MAX_FREE_FRIENDS, freeDateLabel, freeDays,
  type AvailabilityBoard, type AvailabilityChange, type FreeWhen,
} from "@/lib/friendAvailability";
import { tryGetNightArea } from "@/lib/nightAreas";

const labels = { tonight: "Tonight", friday: "Friday", weekend: "Weekend" };

export default function FriendChoiceSheet({ board, onClose, onSaved }: {
  board: AvailabilityBoard; onClose: () => void; onSaved: () => void;
}) {
  const { mine, today } = board;
  const [when, setWhen] = useState<FreeWhen>(() => FREE_WHEN.find(option =>
    freeDays(option, today).join() === mine?.days.join()) ?? "tonight");
  const [area, setArea] = useState(mine?.areaSlug ?? null);
  const [audience, setAudience] = useState(mine?.audience ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const id = useId();
  const days = freeDays(when, today);
  const friends = board.friends.map(({ handle, avatarUrl, free }) => ({
    handle, avatarUrl,
    detail: free ? [free.days.map(freeDateLabel).join(", "), tryGetNightArea(free.areaSlug)?.name].filter(Boolean).join(" · ") : undefined,
  }));
  const picked = audience.filter(handle => friends.some(friend => friend.handle === handle));

  async function save(action: AvailabilityChange["action"]) {
    if (busy) return;
    const account = readProviderAccountSignal();
    setBusy(true);
    setError("");
    const common = { handle: board.viewer, expected: mine?.revision ?? null };
    const request: AvailabilityChange = action === "withdraw" ? { ...common, action }
      : { ...common, action, today, when, areaSlug: area, audience: picked };
    try {
      const result = await signedInActionFetch(AVAILABILITY_PATH, {
        method: "PUT", signal: compositeActionSignal([account, AbortSignal.timeout(8_000)]),
        headers: { "content-type": "application/json" }, body: JSON.stringify(request),
      });
      const body: unknown = await result?.json();
      if (account.aborted) return;
      if (result?.ok) onSaved();
      else setError(errorMessageFrom(body, "Couldn’t save that. Try again."));
    } catch {
      if (!account.aborted) setError("Couldn’t save that. Try again.");
    } finally {
      if (!account.aborted) setBusy(false);
    }
  }

  return (
    <NightSheet title="When are you free?" onClose={onClose} actions={<>
      {error && <p role="alert">{error}</p>}
      <Button shape="pill" size="large" disabled={busy || !picked.length} onClick={() => void save("share")}>
        {busy ? "Saving…" : picked.length ? `Share with ${picked.length} ${picked.length === 1 ? "friend" : "friends"}` : "Choose friends"}
      </Button>
      {mine && <button className="nightAction nightAction--cancel" type="button" disabled={busy} onClick={() => void save("withdraw")}>Withdraw availability</button>}
    </>}>
      <div className="friendFree__actions" role="radiogroup" aria-label="Free on">
        {FREE_WHEN.map(value => <ChipChoice name={id} key={value} checked={when === value} onChange={() => setWhen(value)}>
          {labels[value]}
        </ChipChoice>)}
      </div>
      <p aria-live="polite">{days.map(freeDateLabel).join(", ")} · London time</p>
      <FriendArea area={area} onChange={setArea} />
      <PickFriends label="Only these friends can see it" friends={friends} picked={picked} onPick={setAudience} limit={MAX_FREE_FRIENDS} />
      <p className="friendFree__hint">Clears at midnight after {freeDateLabel(days[days.length - 1]!)}.</p>
    </NightSheet>
  );
}
