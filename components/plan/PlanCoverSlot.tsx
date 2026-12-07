"use client";

import { useEffect, useRef, useState } from "react";
import { PLAN_COVER_PRESETS, type PendingPlanCover } from "@/components/plan/planCoverPreset";
import { PROFILE_IMAGE_PICKER_ACCEPT } from "@/lib/profileImagePicker";
import "./planCoverSlot.css";

export default function PlanCoverSlot({ onPendingCover }: { onPendingCover?: (cover: PendingPlanCover | null) => void }) {
  const [selected, setSelected] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const previewRef = useRef<string | null>(null);
  useEffect(() => () => { if (previewRef.current) URL.revokeObjectURL(previewRef.current); }, []);
  function chooseFile(next: File | null) {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = next ? URL.createObjectURL(next) : null;
    setPreview(previewRef.current);
    setFile(next);
    if (next) onPendingCover?.({ kind: "file", file: next });
  }
  return (
    <section className="planCoverSlot" aria-label="Plan cover">
      <div className="planCoverSlot__hero" data-cover={selected}>
        {preview ? <div className="planCoverSlot__photo" role="img" aria-label="Selected cover" style={{ backgroundImage: `url("${preview}")` }} /> : <span aria-hidden="true">{PLAN_COVER_PRESETS[selected]?.emoji ?? "🍻"}</span>}
      </div>
      <div className="planCoverSlot__choices">
        <label className="planCoverSlot__upload">Upload photo<input type="file" accept={PROFILE_IMAGE_PICKER_ACCEPT} onChange={(event) => {
          const next = event.target.files?.[0] ?? null;
          if (next) { chooseFile(next); }
          event.target.value = "";
        }} /></label>
        {PLAN_COVER_PRESETS.map((preset, index) => (
          <button
            key={preset.emoji}
            type="button"
            className="planCoverSlot__tile"
            data-cover={index}
            aria-label={`Choose ${preset.emoji} cover`}
            aria-pressed={!file && selected === index}
            onClick={() => {
              setSelected(index);
              chooseFile(null);
              onPendingCover?.({ kind: "preset", index });
            }}
          >
            {preset.emoji}
          </button>
        ))}
      </div>
    </section>
  );
}
