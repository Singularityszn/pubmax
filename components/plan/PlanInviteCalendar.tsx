"use client";

import { Button } from "@/components/ui/button";
import { buildCrawlIcs, icsFilename, type IcsCrawl } from "@/lib/icsExport";
import { downloadIcs } from "@/lib/routePanelIcs";

export default function PlanInviteCalendar({ plan, startTime, durationMinutes = null }: {
  plan: IcsCrawl; startTime: string; durationMinutes?: number | null;
}) {
  function saveCalendar() {
    downloadIcs(icsFilename({ id: "", title: plan.title }), buildCrawlIcs(plan, {
      start: new Date(startTime),
      durationMinutes,
      reminderMinutes: 60,
    }));
  }

  return (
    <Button type="button" variant="secondary" size="large" shape="pill" onClick={saveCalendar}>
      Add to calendar
    </Button>
  );
}
