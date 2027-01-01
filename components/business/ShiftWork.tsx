"use client";

import { StockCount } from "@/components/business/BusinessStock";
import PubTabs from "@/components/business/PubTabs";
import { ShiftId, useBusinessRead } from "@/components/business/useBusinessRead";
import { PubPricesProvider } from "@/components/business/usePubPrices";
import { useStockCounts } from "@/components/business/useStockCounts";
import { Button } from "@/components/ui/button";
import { STAFF_ROLES, type Shift } from "@/lib/pubStaff";
import type { StockLine } from "@/lib/pubStock";

function ManagerCount({ venueId }: { venueId: string }) {
  const { data, failed, refresh, began } = useBusinessRead<{ lines: StockLine[] }>(`/api/business/stock?venueId=${encodeURIComponent(venueId)}`, 30_000);
  const { counts, tap, retry } = useStockCounts(venueId, data?.lines ?? null, began, refresh);
  if (failed) return <p role="alert">We couldn&apos;t check stock. <button type="button" className="businessLink" onClick={refresh}>Try again</button></p>;
  if (!data) return <p role="status">Checking stock…</p>;
  if (!counts.length) return <p>There is no stock to count yet.</p>;
  return <div className="businessStock">
    <StockCount counts={counts} onTap={tap} onRetry={retry} reloading={false} waiting={false} ask={{ id: null, turn: 0 }}
      around={null} orders={() => null} till={null} />
  </div>;
}

export default function ShiftWork({ shift, onClose }: { shift: Shift; onClose: () => void }) {
  return (
    <ShiftId.Provider value={shift.id}>
      <div className="businessPub">
        <header className="businessHead">
          <div><h1>{shift.name}</h1><p>{STAFF_ROLES[shift.role]}</p></div>
          <Button type="button" variant="ghost" onClick={onClose}>Back to shifts</Button>
        </header>
        <PubPricesProvider venueId={shift.venueId}>
          <PubTabs venueId={shift.venueId} shown handle={null} onChanged={() => {}} />
        </PubPricesProvider>
        {shift.role === "manager" && <ManagerCount venueId={shift.venueId} />}
      </div>
    </ShiftId.Provider>
  );
}
