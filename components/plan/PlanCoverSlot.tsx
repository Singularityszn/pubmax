"use client";

import { VesselGlyph } from "@/components/brand/VesselGlyph";
import { ImagePlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PLAN_COVER_PRESETS, type PendingPlanCover } from "@/components/plan/planCoverPreset";
import { PROFILE_IMAGE_PICKER_ACCEPT } from "@/lib/profileImagePicker";
import "./planCoverSlot.css";

export default function PlanCoverSlot({ onPendingCover, initialPendingCover, disabled = false }: {
  onPendingCover?: (cover: PendingPlanCover | null) => void;
  initialPendingCover?: PendingPlanCover;
  disabled?: boolean;
}) {
  const [selected, setSelected] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const previewRef = useRef<string | null>(null);
  const notifyPendingCover = useRef(onPendingCover);
  const initialCoverSent = useRef(false);
  useEffect(() => { notifyPendingCover.current = onPendingCover; }, [onPendingCover]);
  useEffect(() => {
    if (!initialPendingCover || initialCoverSent.current) return;
    initialCoverSent.current = true;
    notifyPendingCover.current?.(initialPendingCover);
  }, [initialPendingCover]);
  useEffect(() => () => { if (previewRef.current) URL.revokeObjectURL(previewRef.current); }, []);
  function chooseFile(next: File | null) {
    if (disabled) return;
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = next ? URL.createObjectURL(next) : null;
    setPreview(previewRef.current);
    setFile(next);
    if (next) onPendingCover?.({ kind: "file", file: next });
  }
  return (
    <section className="planCoverSlot" aria-label="Plan cover">
      <div className="planCoverSlot__hero" style={{ backgroundColor: PLAN_COVER_PRESETS[selected]?.color ?? PLAN_COVER_PRESETS[0].color }}>
        {preview ? <div className="planCoverSlot__photo" role="img" aria-label="Selected cover" style={{ backgroundImage: `url("${preview}")` }} /> : <VesselGlyph className="planCoverSlot__art" kind={PLAN_COVER_PRESETS[selected]?.kind ?? "beer"} arch />}
        <label className="planCoverSlot__upload"><ImagePlus size={19} aria-hidden="true" /><input aria-label="Upload cover photo" type="file" disabled={disabled} accept={PROFILE_IMAGE_PICKER_ACCEPT} onChange={(event) => {
          const next = event.target.files?.[0] ?? null;
          if (next) { chooseFile(next); }
          event.target.value = "";
        }} /></label>
      </div>
      <div className="planCoverSlot__choices">
        <span className="planCoverSlot__label">Theme</span>
        {PLAN_COVER_PRESETS.map((preset, index) => (
          <button
            key={preset.name}
            type="button"
            disabled={disabled}
            className="planCoverSlot__tile"
            style={{ backgroundColor: preset.color }}
            aria-label={`Choose ${preset.name} cover`}
            aria-pressed={!file && selected === index}
            onClick={() => {
              if (disabled) return;
              setSelected(index);
              chooseFile(null);
              onPendingCover?.({ kind: "preset", index });
            }}
          >
            <VesselGlyph className="planCoverSlot__tileArt" kind={preset.kind} arch />
          </button>
        ))}
      </div>
    </section>
  );
}
