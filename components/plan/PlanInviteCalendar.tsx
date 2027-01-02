"use client";

import { Button } from "@/components/ui/button";
import { buildCrawlIcs, icsFilename, type IcsCrawl } from "@/lib/icsExport";
import { planInviteShareUrl } from "@/lib/planCrewInviteUrl";
import { downloadIcs } from "@/lib/routePanelIcs";

export default function PlanInviteCalendar({ plan, token, startTime, durationMinutes = null }: {
  plan: IcsCrawl; token: string; startTime: string; durationMinutes?: number | null;
}) {
  function saveCalendar() {
    downloadIcs(icsFilename({ id: "", title: plan.title }), buildCrawlIcs({
      ...plan,
      url: planInviteShareUrl(token, window.location.href) ?? undefined,
    }, {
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
