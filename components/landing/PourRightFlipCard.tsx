"use client";

import { useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import Link from "next/link";
import { buildPourBoroughMapHref } from "@/lib/landingPourLinks";
import { ICON_SIZE } from "@/lib/iconScale";
import { RotateCw } from "lucide-react";

import {
  LONDON_BOROUGH_TILES,
  type PourDrinkRow,
  type PourLane,
} from "@/lib/landingPourData";
import { formatPence } from "@/lib/formatGbp";

import "./pourRightFlipCard.css";

export type PourRightFlipCardProps = {
  lane: PourLane;
  budgetPence: number;
  matchingRows: readonly PourDrinkRow[];
  litBoroughs: ReadonlySet<string>;
  allLaneBoroughs: ReadonlySet<string>;
};

type RoundRow = {
  key: string;
  row: PourDrinkRow;
  pours: number;
  changePence: number;
};

function compareRowsByPrice(a: PourDrinkRow, b: PourDrinkRow): number {
  return (
    a.pricePence - b.pricePence ||
    a.drink.localeCompare(b.drink) ||
    a.pub.localeCompare(b.pub) ||
    a.borough.localeCompare(b.borough)
  );
}

function rowKey(row: PourDrinkRow): string {
  return `${row.drink}\u0000${row.pricePence}\u0000${row.pub}\u0000${row.borough}`;
}

function roundFor(row: PourDrinkRow, budgetPence: number): RoundRow {
  return {
    key: row.id,
    row,
    pours: Math.floor(budgetPence / row.pricePence),
    changePence: budgetPence % row.pricePence,
  };
}

function selectRoundRows(rows: readonly PourDrinkRow[], budgetPence: number): RoundRow[] {
  const affordableRows = rows
    .filter((row) => row.pricePence > 0 && row.pricePence <= budgetPence)
    .sort(compareRowsByPrice);

  const distinctRows: PourDrinkRow[] = [];
  const seenRows = new Set<string>();
  for (const row of affordableRows) {
    const key = rowKey(row);
    if (seenRows.has(key)) continue;
    seenRows.add(key);
    distinctRows.push(row);
  }

  const cheapest = distinctRows[0];
  if (!cheapest) return [];

  const premium = distinctRows[distinctRows.length - 1] ?? cheapest;
  const selected = new Map<string, PourDrinkRow>();
  const selectedDrinks = new Set<string>();

  const addRow = (row: PourDrinkRow) => {
    const key = rowKey(row);
    if (selected.has(key)) return;
    selected.set(key, row);
    selectedDrinks.add(row.drink);
  };

  addRow(cheapest);
  addRow(premium);

  for (const row of distinctRows) {
    if (selected.size >= 4) break;
    if (!selectedDrinks.has(row.drink)) addRow(row);
  }

  for (const row of distinctRows) {
    if (selected.size >= 4) break;
    addRow(row);
  }

  return [...selected.values()]
    .sort(compareRowsByPrice)
    .map((row) => roundFor(row, budgetPence));
}

function compareLead(round: RoundRow): string {
  return `${round.pours}x ${round.row.drink} (${formatPence(round.row.pricePence)})`;
}

function compareValue(round: RoundRow): string {
  return `${compareLead(round)} + ${formatPence(round.changePence)} change`;
}

export default function PourRightFlipCard({
  lane,
  budgetPence,
  matchingRows,
  litBoroughs,
  allLaneBoroughs,
}: PourRightFlipCardProps) {
  const [flipped, setFlipped] = useState(false);
  const [hoveredBorough, setHoveredBorough] = useState<string | null>(null);
  const whereButtonRef = useRef<HTMLButtonElement>(null);
  const whatButtonRef = useRef<HTMLButtonElement>(null);
  const reactId = useId();
  const whereFaceId = `${reactId}-where-face`;
  const whatFaceId = `${reactId}-what-face`;
  const whereButtonId = `${reactId}-where-button`;
  const whatButtonId = `${reactId}-what-button`;

  const laneBackedMatchingRows = useMemo(() => {
    const laneRowIds = new Set(lane.rows.map((row) => row.id));
    return matchingRows.filter((row) => laneRowIds.has(row.id));
  }, [lane.rows, matchingRows]);

  const roundRows = useMemo(
    () => selectRoundRows(laneBackedMatchingRows, budgetPence),
    [laneBackedMatchingRows, budgetPence],
  );

  const cheapestLaneRow = useMemo(() => {
    let cheapest: PourDrinkRow | null = null;
    for (const row of lane.rows) {
      if (row.pricePence <= 0) continue;
      if (!cheapest || row.pricePence < cheapest.pricePence) cheapest = row;
    }
    return cheapest;
  }, [lane.rows]);

  const cheapestRound = roundRows[0];
  const premiumRound = roundRows[roundRows.length - 1];
  const hasComparison = Boolean(
    cheapestRound && premiumRound && cheapestRound.key !== premiumRound.key,
  );

  const boroughWord = litBoroughs.size === 1 ? "borough" : "boroughs";

  const selectFace = (nextFlipped: boolean, moveFocus = false) => {
    setFlipped(nextFlipped);
    if (!moveFocus) return;
    const button = nextFlipped ? whatButtonRef.current : whereButtonRef.current;
    button?.focus();
  };

  const handleSwitcherKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const chooseWhat = event.key === "ArrowRight" || event.key === "End";
    const chooseWhere = event.key === "ArrowLeft" || event.key === "Home";
    if (!chooseWhat && !chooseWhere) return;
    event.preventDefault();
    selectFace(chooseWhat, true);
  };

  return (
    <aside
      className={flipped ? "prfcCard isFlipped" : "prfcCard"}
      aria-label="Where in London and what the budget buys"
    >
      <div className="prfcTopBar">
        <div
          className="prfcSwitcher"
          role="tablist"
          aria-label="Choose results view"
          aria-orientation="horizontal"
          onKeyDown={handleSwitcherKeyDown}
        >
          <button
            ref={whereButtonRef}
            id={whereButtonId}
            type="button"
            role="tab"
            className={flipped ? "prfcSwitchBtn" : "prfcSwitchBtn isActive"}
            aria-selected={!flipped}
            aria-controls={whereFaceId}
            tabIndex={flipped ? -1 : 0}
            onClick={() => selectFace(false)}
          >
            By borough
          </button>
          <button
            ref={whatButtonRef}
            id={whatButtonId}
            type="button"
            role="tab"
            className={flipped ? "prfcSwitchBtn isActive" : "prfcSwitchBtn"}
            aria-selected={flipped}
            aria-controls={whatFaceId}
            tabIndex={flipped ? 0 : -1}
            onClick={() => selectFace(true)}
          >
            Compare drinks
          </button>
        </div>

        <span className="prfcCountSlot">
          {flipped ? (
            <>
              <span className="prfcFigure">{formatPence(budgetPence)}</span> · {lane.label}
            </>
          ) : hoveredBorough ? (
            hoveredBorough
          ) : (
            <>
              <span className="prfcFigure">{litBoroughs.size}</span> {boroughWord}
            </>
          )}
        </span>

        <button
          type="button"
          className="prfcFlipBtn"
          aria-label={flipped ? "Show boroughs" : "Compare drinks"}
          onClick={() => setFlipped((current) => !current)}
        >
          <RotateCw size={ICON_SIZE.control} aria-hidden="true" />
        </button>
      </div>

      <div className="prfcScene">
        <div className={flipped ? "prfcInner isFlipped" : "prfcInner"}>
          <section
            id={whereFaceId}
            className="prfcFace prfcFaceFront"
            role="tabpanel"
            aria-labelledby={whereButtonId}
            aria-hidden={flipped}
            inert={flipped ? true : undefined}
          >
            <div className="prfcFrontContent">
              <div className="prfcBoroughGrid" role="group" aria-label="London boroughs matching your budget">
                {LONDON_BOROUGH_TILES.map((tile) => {
                  const isLit = litBoroughs.has(tile.name);
                  const hasSample = allLaneBoroughs.has(tile.name);
                  const state = isLit ? "lit" : hasSample ? "above" : "none";
                  const label = `${tile.name}: ${isLit ? "within budget" : hasSample ? "above budget" : "no listed prices"}`;
                  const props = {
                    className: `prfcBoroughTile prfcBoroughTile--${state}`,
                    style: { gridColumn: tile.col + 1, gridRow: tile.row + 1 },
                    title: label,
                    "aria-label": `${tile.code}, ${label}`,
                    onMouseEnter: () => setHoveredBorough(tile.name),
                    onMouseLeave: () => setHoveredBorough(null),
                  };
                  return hasSample ? (
                    <Link<string> key={tile.code} {...props} href={buildPourBoroughMapHref(lane.id, budgetPence, tile.name)} prefetch={false}
                      onFocus={() => setHoveredBorough(tile.name)} onBlur={() => setHoveredBorough(null)}>
                      {tile.code}
                    </Link>
                  ) : <span key={tile.code} {...props}>{tile.code}</span>;
                })}
              </div>

              <div className="prfcBoroughLegend" aria-hidden="true">
                <span><i className="prfcLegDot prfcLegDot--lit" /> In budget</span>
                <span><i className="prfcLegDot prfcLegDot--above" /> Higher</span>
                <span><i className="prfcLegDot prfcLegDot--none" /> Unlisted</span>
              </div>
            </div>
          </section>

          <section
            id={whatFaceId}
            className="prfcFace prfcFaceBack"
            role="tabpanel"
            aria-labelledby={whatButtonId}
            aria-hidden={!flipped}
            inert={!flipped ? true : undefined}
          >
            <div className="prfcBackContent">
              {cheapestRound && premiumRound ? (
                <>
                  <div className="prfcCompare" role="group" aria-label="Recorded drink comparison at this budget">
                    <div className="prfcCompareLine">
                      <strong className="prfcCompareText" title={compareLead(premiumRound)}>
                        <span className="prfcFigure">{premiumRound.pours}x</span> {premiumRound.row.drink}{" "}
                        <span className="prfcFigure">({formatPence(premiumRound.row.pricePence)})</span>
                      </strong>
                    </div>
                    {hasComparison ? (
                      <>
                        <span className="prfcCompareVs" aria-hidden="true">vs</span>
                        <div className="prfcCompareLine prfcCompareLine--value">
                          <strong className="prfcCompareText" title={compareValue(cheapestRound)}>
                            <span className="prfcFigure">{cheapestRound.pours}x</span> {cheapestRound.row.drink}{" "}
                            <span className="prfcFigure">
                              ({formatPence(cheapestRound.row.pricePence)}) + {formatPence(cheapestRound.changePence)}
                            </span>{" "}
                            change
                          </strong>
                        </div>
                      </>
                    ) : null}
                  </div>

                  <ul className="prfcRoundList" aria-label="Recorded drinks and exact round maths">
                    {roundRows.map((round) => (
                      <li key={round.key} className="prfcRoundRow">
                        <div className="prfcRoundCopy">
                          <strong>{round.row.drink}</strong>
                          <span>{round.row.pub} · {round.row.borough}</span>
                        </div>
                        <div className="prfcRoundMath">
                          <strong>
                            <span className="prfcFigure">{round.pours}x · {formatPence(round.row.pricePence)}</span> each
                          </strong>
                          <span>
                            <span className="prfcFigure">{formatPence(round.changePence)}</span> change
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="prfcEmpty">
                  {cheapestLaneRow
                    ? `${lane.label} start at ${formatPence(cheapestLaneRow.pricePence)} (${cheapestLaneRow.drink} at ${cheapestLaneRow.pub})`
                    : `No ${lane.label.toLowerCase()} prices listed yet.`}
                </p>
              )}
            </div>
          </section>
        </div>
      </div>
    </aside>
  );
}
