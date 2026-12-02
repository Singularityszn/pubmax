"use client";

import { useCallback, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";

export function useProfilePostCount(authorHandle: string) {
  const { user, accountRevision } = useAuth();
  const key = `${user?.id ?? ""}:${accountRevision}:${authorHandle}`;
  const [read, setRead] = useState<{ key: string; count: number | null } | null>(null);
  const receiveCount = useCallback((count: number | null) => {
    setRead({ key, count });
  }, [key]);
  return {
    count: user && read?.key === key ? read.count ?? undefined : undefined,
    receiveCount,
  };
}
