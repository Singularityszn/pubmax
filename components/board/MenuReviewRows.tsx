import { BOARD_READ_CONFIDENCE_LABEL } from "@/lib/boardRead";
import { drinkMeasureName, DRINK_MEASURES, DRINK_MEASURE_LABEL, DRINK_MEASURE_LABEL_MAX, type DrinkMeasure } from "@/lib/drinkMeasure";
import { DRINK_CATEGORIES, categoryLabel, type DrinkCategory } from "@/lib/drinks";
import type { BoardRowDraft } from "@/lib/menuScan";

export default function MenuReviewRows({ rows, busy, update }: {
  rows: BoardRowDraft[];
  busy: boolean;
  update: (id: string, patch: Partial<BoardRowDraft>) => void;
}) {
  return <ul className="boardReaderRows">
    {rows.map((row) => (
      <li key={row.id} className="boardReaderRow" data-testid="board-row">
        <label className="boardReaderTick">
          <input type="checkbox" checked={row.ticked} disabled={busy}
            onChange={(event) => update(row.id, { ticked: event.target.checked })} />
          <span className="boardReaderName">{row.name || "Unnamed drink"}</span>
        </label>
        <span className="boardReaderFigure">£{row.priceGbp || "?"}</span>
        <p className="boardReaderMeta">{row.measure === "other" && !row.measureLabel ? "Size not shown" : drinkMeasureName(row.measure, row.measureLabel)} · {BOARD_READ_CONFIDENCE_LABEL[row.confidence]}</p>
        <details className="boardReaderEdit">
          <summary aria-label={`Edit ${row.name || "drink"}`}>Edit</summary>
        <fieldset className="boardReaderFields" disabled={!row.ticked || busy}>
          <legend className="sr-only">Edit {row.name || "drink"}</legend>
          <label>Drink
            <input value={row.name} maxLength={80} onChange={(e) => update(row.id, { name: e.target.value })} />
          </label>
          <label>Category
            <select value={row.category} onChange={(e) => update(row.id, { category: e.target.value as DrinkCategory })}>
              {DRINK_CATEGORIES.map((category) => <option key={category} value={category}>{categoryLabel(category)}</option>)}
            </select>
          </label>
          <label>Serving
            <select value={row.measure} onChange={(e) => update(row.id, { measure: e.target.value as DrinkMeasure, measureLabel: "" })}>
              {DRINK_MEASURES.map((measure) => <option key={measure} value={measure}>{DRINK_MEASURE_LABEL[measure]}</option>)}
            </select>
          </label>
          <label>Price (£)
            <input inputMode="decimal" value={row.priceGbp} onChange={(e) => update(row.id, { priceGbp: e.target.value })} />
          </label>
          {row.measure === "other" ? <label>Serving on the menu
            <input value={row.measureLabel} maxLength={DRINK_MEASURE_LABEL_MAX} placeholder="Size not shown"
              onChange={(e) => update(row.id, { measureLabel: e.target.value })} />
          </label> : null}
        </fieldset>
        </details>
      </li>
    ))}
  </ul>;
}
