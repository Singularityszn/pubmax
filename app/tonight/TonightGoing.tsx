"use client";

import type { Route } from "next";
import { useState } from "react";

import { PintPriceBadge } from "@/components/PriceBadge";
import { RowList, RowListItem } from "@/components/ui/row-list";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { tonightGoingCount, type TonightGoing, type TonightGoingPub } from "@/lib/tonightGoing";

const TITLE = "Where people are going";

function GoingRows({ rows }: { rows: readonly TonightGoingPub[] }) {
  return (
    <RowList className="tonightNumberedList" label={TITLE}>
      {rows.map((row, index) => (
        <RowListItem
          key={row.venueId}
          href={(row.mapHref ?? `/map?sel=${encodeURIComponent(row.venueId)}`) as Route}
          lead={<span className="tonightRank">{index + 1}</span>}
          title={row.name}
          meta={`${row.area} · ${tonightGoingCount(row.drinkers)}`}
          trailing={row.priceGbp === null ? null : <PintPriceBadge priceGbp={row.priceGbp} venueId={row.venueId} />}
        />
      ))}
    </RowList>
  );
}

/**
 * Busy or Quiet, ranked by how many drinkers logged a price at each pub this
 * week. With too few logs to rank, the section says so and offers no toggle.
 */
export default function TonightGoing({ going }: { going: TonightGoing }) {
  const [mode, setMode] = useState<"busy" | "quiet">("busy");
  return (
    <section className="tonightSection tonightGoing" aria-labelledby="tonight-going-title" data-testid="tonight-going">
      <h2 className="tonightSectionTitle" id="tonight-going-title">{TITLE}</h2>
      {going ? (
        <Tabs value={mode} onValueChange={(value) => setMode(value === "quiet" ? "quiet" : "busy")} className="tonightGoingTabs">
          <p className="tonightGoingLine">{mode === "busy" ? "Most" : "Fewest"} drinkers who logged a price this week</p>
          <TabsList aria-label="Busy or quiet" className="tonightGoingSwitch">
            <TabsTrigger value="busy">Busy</TabsTrigger>
            <TabsTrigger value="quiet">Quiet</TabsTrigger>
          </TabsList>
          <TabsContent value="busy"><GoingRows rows={going.busy} /></TabsContent>
          <TabsContent value="quiet"><GoingRows rows={going.quiet} /></TabsContent>
        </Tabs>
      ) : (
        <p className="tonightGoingLine">Not enough drinkers have logged a price this week to say which pubs are busy. Every pint you log counts.</p>
      )}
    </section>
  );
}
