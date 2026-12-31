"use client";

import { useEffect, useRef, type MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import type { PubPalAppearance } from "@/lib/pubPal";
import { palLookInWords } from "@/lib/palLook";
import PalLookPicker from "./PalLookPicker";

/** Dressing a Pal that is already saved. Nothing is stored until Save. */
export default function PalLookEditor({ trying, saving, blocked, error, onTry, onSave, onCancel }: {
  trying: PubPalAppearance;
  saving: boolean;
  /** Another change to this Pal is still being saved. */
  blocked: boolean;
  error: string | null;
  onTry: (appearance: PubPalAppearance) => void;
  onSave: (event: MouseEvent<HTMLElement>) => void;
  onCancel: (event: MouseEvent<HTMLElement>) => void;
}) {
  const editor = useRef<HTMLElement>(null);
  useEffect(() => {
    const section = editor.current;
    section?.focus({ preventScroll: true });
    section?.closest(".palHomeHero")?.scrollIntoView({ block: "start" });
  }, []);
  return (
    <section ref={editor} tabIndex={-1} className="palLookEditor" aria-label="Change its look">
      <fieldset disabled={saving}>
        <PalLookPicker appearance={trying} onChange={(change) => onTry({ ...trying, ...change })} />
      </fieldset>
      <p className="sr-only" role="status">{palLookInWords(trying)}</p>
      {error ? <p className="palError" role="alert">{error}</p> : null}
      <div className="palLookActions">
        <Button type="button" shape="pill" disabled={saving || blocked} onClick={onSave}>{saving ? "Saving" : "Save its look"}</Button>
        <Button type="button" variant="ghost" shape="pill" disabled={saving} onClick={onCancel}>Cancel</Button>
      </div>
    </section>
  );
}
