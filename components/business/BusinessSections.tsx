"use client";

import { useState } from "react";

import type { StockAsk } from "@/components/business/BusinessStock";
import { useBusinessRead } from "@/components/business/useBusinessRead";
import { PubPricesProvider } from "@/components/business/usePubPrices";
import { useTableInbox } from "@/components/business/useTableInbox";
import { lazyPanel } from "@/components/map/lazyPanel";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { BusinessPub } from "@/lib/businessPubs";
import { BUSINESS_SECTION_LABELS, BUSINESS_SECTIONS, readBusinessSection, withBusinessSection, type BusinessSection } from "@/lib/businessRoute";
import type { PubGuestRewards } from "@/lib/pubRewards";

const WAIT = <p className="businessSectionWait" role="status">Loading…</p>;

const Tonight = lazyPanel(() => import("@/components/business/BusinessTonight"), "Tonight did not load.", WAIT);
const Prices = lazyPanel(() => import("@/components/business/BusinessPrices"), "Your prices did not load.", WAIT);
const Stock = lazyPanel(() => import("@/components/business/BusinessStock"), "Your stock did not load.", WAIT);
const YourPage = lazyPanel(() => import("@/components/business/BusinessYourPage"), "Your page did not load.", WAIT);

/** A section shows once it has something in it. */
const PRELOAD: Partial<Record<BusinessSection, () => Promise<unknown>>> = {
  tonight: Tonight.preload,
  prices: Prices.preload,
  stock: Stock.preload,
  page: YourPage.preload,
};
const SHOWN = BUSINESS_SECTIONS.filter((section) => section in PRELOAD);

/** The section the address names, when we show it. */
function namedSection(): BusinessSection {
  const named = readBusinessSection(window.location.search);
  return SHOWN.includes(named) ? named : SHOWN[0]!;
}

/** Fetch the opening section's code while the pubs are still being read. */
export function preloadBusinessSection(): void {
  void PRELOAD[namedSection()]?.().catch(() => {});
}

export default function BusinessSections({ pub, pubs, scanned, onChoose }: {
  pub: BusinessPub;
  /** A code a phone camera opened this page with, or nothing. */
  scanned: string;
  pubs: readonly BusinessPub[];
  onChoose: (venueId: string) => void;
}) {
  const [setup, setSetup] = useState(false);
  const [section, setSection] = useState(namedSection);
  const [stockAsk, setStockAsk] = useState<StockAsk>({ id: null, turn: 0 });
  const [costsAsk, setCostsAsk] = useState(0);
  const inbox = useTableInbox(pub.venueId);
  const offers = useBusinessRead<PubGuestRewards>(`/api/pub-rewards?venueId=${encodeURIComponent(pub.venueId)}`, null);
  // The address keeps the section, so a reload opens the same one. A section is not a step back.
  const open = (next: string) => {
    const chosen = next as BusinessSection;
    setSection(chosen);
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${withBusinessSection(window.location.search, chosen)}`);
  };
  return (
    <div className="businessPub">
      <header className="businessHead">
        <h1>{pub.name}</h1>
        {pubs.length > 1 ? (
          <label>
            <span className="sr-only">Choose a pub</span>
            <select value={pub.venueId} onChange={(event) => onChoose(event.target.value)}>
              {pubs.map((row) => <option key={row.venueId} value={row.venueId}>{row.name}, {row.area}</option>)}
            </select>
          </label>
        ) : null}
        {!setup || section !== "stock" ? (
          <button type="button" className="businessLink" onClick={() => { setSetup(true); open("stock"); }}>Set up stock</button>
        ) : null}
      </header>
      <Tabs variant="sections" value={section} onValueChange={open} className="businessSections">
        <TabsList aria-label={`${pub.name} sections`}>
          {SHOWN.map((key) => (
            <TabsTrigger key={key} value={key} onPointerEnter={() => void PRELOAD[key]?.().catch(() => {})}>
              {BUSINESS_SECTION_LABELS[key]}
              {key === "tonight" && inbox.waiting > 0 ? (
                <>
                  <span className="businessTabCount" aria-hidden="true">{inbox.waiting}</span>
                  <span className="sr-only">, {inbox.waiting} waiting</span>
                </>
              ) : null}
            </TabsTrigger>
          ))}
        </TabsList>
        {/* A section keeps what was typed in it, and a guest code keeps its attempt, while another is open. */}
        <PubPricesProvider venueId={pub.venueId}>
          <TabsContent value="tonight" keepMounted>
            <Tonight pub={pub} shown={section === "tonight"} inbox={inbox} scanned={scanned} takesCodes={Boolean(scanned || offers.data?.rewards.length)} codesAnswered={offers.at > 0} onPrices={() => open("prices")}
              onCosts={() => {
                open("prices");
                setCostsAsk((turn) => turn + 1);
              }}
              onStock={(id) => {
                setSetup(false);
                open("stock");
                setStockAsk((held) => ({ id, turn: held.turn + 1 }));
              }} />
          </TabsContent>
          <TabsContent value="prices" keepMounted><Prices venueId={pub.venueId} shown={section === "prices"} costsAsk={costsAsk} /></TabsContent>
        </PubPricesProvider>
        <TabsContent value="stock" keepMounted><Stock venueId={pub.venueId} pubName={pub.name} ask={stockAsk} active={section === "stock"}
          setup={setup && section === "stock" ? { onClose: () => setSetup(false), onCosts: () => open("prices") } : undefined} /></TabsContent>
        <TabsContent value="page" keepMounted><YourPage venueId={pub.venueId} offers={offers} /></TabsContent>
      </Tabs>
    </div>
  );
}
