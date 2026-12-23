"use client";

import { Button } from "@/components/ui/button";
import { buildCrawlIcs, icsFilename, type IcsCrawl } from "@/lib/icsExport";
import { downloadIcs } from "@/lib/routePanelIcs";

export default function PlanInviteCalendar({ plan, startTime }: { plan: IcsCrawl; startTime: string }) {
  function saveCalendar() {
    downloadIcs(icsFilename({ id: "", title: plan.title }), buildCrawlIcs(plan, {
      start: new Date(startTime),
      durationMinutes: null,
      reminderMinutes: 60,
    }));
  }

  return (
    <Button type="button" variant="secondary" size="large" shape="pill" onClick={saveCalendar}>
      Add to calendar
    </Button>
  );
}
