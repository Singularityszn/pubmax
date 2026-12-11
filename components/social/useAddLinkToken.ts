"use client";
import { useEffect, useState } from "react";
import { parseAddLinkToken } from "@/lib/addLinkToken";

export function useAddLinkToken(token: string | null, accountId: string | null, resolved: boolean) {
  const [binding, setBinding] = useState({ accountId, invalidated: false });
  const switched = resolved && binding.accountId !== accountId;
  const invalidated = binding.invalidated || (switched && binding.accountId !== null);
  if (switched) setBinding({ accountId, invalidated });
  useEffect(() => {
    if (!invalidated) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("t");
    url.searchParams.delete("auto");
    window.history.replaceState(window.history.state, "", url);
  }, [invalidated]);
  return { token: invalidated ? null : parseAddLinkToken(token), invalidated };
}
