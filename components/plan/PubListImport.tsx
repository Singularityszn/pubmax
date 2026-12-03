"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { Button } from "@/components/ui/button";
import { PUB_IMPORT_REVIEW_KEY } from "@/lib/planSignIn";
import { safeSessionStorage, safeStorageGet, safeStorageRemove } from "@/lib/safeStorage";

import "./pubListImport.css";

const ImportSession = dynamic(() => import("./PubListImportSession").then((module) => module.ImportSession), { loading: () => null });

export default function PubListImport() {
  const { user, accountRevision } = useAuth();
  const { phase } = useViewerSession();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (phase === "signed-in" && safeStorageGet(safeSessionStorage(), PUB_IMPORT_REVIEW_KEY)) {
      void Promise.resolve().then(() => setOpen(true));
    }
  }, [phase]);
  return <div className="pubImportDoor">
    <p className="pubImportDoor__hint">Already have a list of pubs?</p>
    <Button ref={triggerRef} type="button" variant="secondary" onClick={() => setOpen(true)}>Import a pub list</Button>
    {open ? <ImportSession key={`${user?.id ?? phase}:${accountRevision}`} phase={phase} returnFocusRef={triggerRef} onClose={() => { safeStorageRemove(safeSessionStorage(), PUB_IMPORT_REVIEW_KEY); setOpen(false); }} /> : null}
  </div>;
}
