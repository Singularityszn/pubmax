import "server-only";

import { sharePicture } from "@/lib/sharePicture.server";
import { CardShell, OG, OG_SIZE, Wordmark, OG_HEADING_FONT } from "@/lib/ogBrand";
import { clampOgText } from "@/lib/ogCardText";
import { pintIndexMonthLabel } from "@/lib/pintIndexArchive";
import { wrappedLines, wrappedSavingsSource, type MonthlyWrapped } from "@/lib/monthlyWrapped";

export function monthlyWrappedImage(wrap: MonthlyWrapped, crewDay: string) {
  const source = wrappedSavingsSource(wrap);
  return sharePicture(
    <CardShell>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <Wordmark /><span style={{ color: OG.coral, fontSize: 30, fontWeight: 700 }}>Monthly Wrapped</span>
      </div>
      <div style={{ display: "flex", color: OG.ink, fontFamily: OG_HEADING_FONT, fontSize: 72, fontWeight: 700 }}>{pintIndexMonthLabel(wrap.month)}</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 24 }}>
        {wrappedLines(wrap, crewDay).map((line) => (
          <div key={line.label} style={{ display: "flex", flexDirection: "column", width: 495 }}>
            <span style={{ color: OG.muted, fontSize: 21 }}>{line.label}</span>
            <span style={{ color: OG.ink, fontSize: 36, fontWeight: 700 }}>{clampOgText(line.value, 45, "")}</span>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", color: OG.inkSoft, fontSize: 21 }}>
        {source ?? "From my visits and prices on PUBMAXX."}
      </div>
    </CardShell>,
    { ...OG_SIZE, headers: { "Cache-Control": "private, no-store", "Vary": "Authorization" } },
  );
}
