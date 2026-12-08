"use client";

import type { Route } from "next";
import Link from "next/link";
import { Clock, MapPin } from "lucide-react";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import { usePlanCardDetail } from "@/components/messages/usePlanCardDetail";
import { usePlanChatSent } from "@/components/plan/PlanChatSend";
import { planJoinedLine, type MessagePlanDetail } from "@/lib/messagePlanDetail";
import { planChatHref } from "@/lib/planChatSent";
import { tonightPlans } from "@/lib/tonightPlans";
import { planInProgress } from "@/lib/planInProgress";
import type { SavedPlanPage } from "@/lib/authorCrawlList";
import { authedFetch } from "@/lib/authedFetch";
import { isPlanId } from "@/lib/planId";
import { discardBody } from "@/lib/responseBody";

type PlanSummary = SavedPlanPage["plans"][number];

const OWN_PLAN_PAGES_MAX = 5;

const LONDON_DAY = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", dateStyle: "short" });
const LONDON_TIME = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "numeric", minute: "2-digit", hour12: true });
const LONDON_WEEKDAY = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "short" });

/** "Tonight, 7:00 pm" or "Saturday 12 Dec, 7:00 pm". */
function planWhen(startTime: string, nowMs: number): string {
  const at = new Date(Date.parse(startTime));
  const day = LONDON_DAY.format(at) === LONDON_DAY.format(new Date(nowMs)) ? "Tonight" : LONDON_WEEKDAY.format(at);
  return `${day}, ${LONDON_TIME.format(at)}`;
}

type PlanRead = { status: "loading" | "failed" } | { status: "ready"; plans: PlanSummary[] };

function useOwnPlans(userId: string | null): PlanRead {
  const [read, setRead] = useState<{ userId: string; result: PlanRead } | null>(null);
  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    void (async () => {
      try {
        // Pages come newest-created first, so the plan for tonight can sit on any page.
        const all: PlanSummary[] = [];
        for (let page = 0; page < OWN_PLAN_PAGES_MAX && !controller.signal.aborted; page += 1) {
          const response = await authedFetch(
            `/api/plans?offset=${all.length}`,
            { signal: controller.signal, cache: "no-store" },
            { requiresIdentity: true },
          );
          if (!response.ok) {
            discardBody(response);
            throw new Error("plans");
          }
          const body = (await response.json()) as SavedPlanPage | null;
          if (!Array.isArray(body?.plans)) throw new Error("plans");
          all.push(...body.plans);
          if (body.plans.length === 0 || all.length >= body.total) break;
        }
        if (!controller.signal.aborted) setRead({ userId, result: { status: "ready", plans: all.filter((plan) => isPlanId(plan.id)) } });
      } catch {
        if (!controller.signal.aborted) setRead({ userId, result: { status: "failed" } });
      }
    })();
    return () => controller.abort();
  }, [userId]);
  return read && read.userId === userId ? read.result : { status: "loading" };
}

function PlanRow({ plan, nowMs, detail, chatId, lead = false }: {
  plan: PlanSummary; nowMs: number; detail?: MessagePlanDetail | null; chatId?: string | null; lead?: boolean;
}) {
  const stops = detail?.stops.map((stop) => stop.name) ?? [];
  const joined = planJoinedLine(detail?.joined ?? []);
  const planHref = `/plan/${plan.id}` as Route;
  return (
    <li className="tonightGlassRow" data-testid={lead ? "tonight-your-plan" : undefined}>
      <span className="tonightPlanArt" aria-hidden="true">
        <svg viewBox="0 0 64 64" focusable="false">
          <path d="M12 54V30a20 20 0 0 1 40 0v24" />
          <path d="M20 54V31a12 12 0 0 1 24 0v23" />
          <text x="32" y="44" textAnchor="middle">{plan.title.trim().charAt(0).toLocaleUpperCase("en-GB") || "P"}</text>
        </svg>
      </span>
      <div className="tonightGlassBody">
        <h3 className="tonightGlassTitle"><Link<string> href={planHref} prefetch={false}>{plan.title}</Link></h3>
        <p className="tonightGlassDetail"><Clock size={14} aria-hidden="true" /> {planWhen(plan.startTime, nowMs)}</p>
        {stops.length ? <p className="tonightGlassDetail"><MapPin size={14} aria-hidden="true" /> {stops.join(" → ")}</p> : null}
        {detail?.perHead ? <p className="tonightGlassDetail">{detail.perHead} a head</p> : null}
        {lead ? <Link<string> className="tonightChip" href={chatId ? planChatHref(chatId, plan.id) : planHref} prefetch={false}>{chatId ? "Open the chat" : "Open the plan"}</Link> : null}
        {joined ? <p className="tonightGlassDetail">{joined}</p> : null}
      </div>
    </li>
  );
}

function LeadPlanRow({ plan, nowMs }: { plan: PlanSummary; nowMs: number }) {
  const chatId = usePlanChatSent(plan.id);
  const handle = useAuth().handle ?? "";
  const detail = usePlanCardDetail(plan.id, handle);
  return <PlanRow plan={plan} nowMs={nowMs} detail={detail} chatId={chatId} lead />;
}

export default function TonightPlans() {
  const userId = useAuth().user?.id ?? null;
  const read = useOwnPlans(userId);
  const [nowMs] = useState(() => Date.now());
  const [drafting, setDrafting] = useState(false);
  useEffect(() => {
    void Promise.resolve().then(() => setDrafting(planInProgress()));
  }, []);
  const { lead, others } = tonightPlans(read.status === "ready" ? read.plans : [], nowMs);
  const visible = lead ? [lead, ...others] : [];
  if (!userId || read.status !== "ready" || visible.length === 0) {
    return (
      <div data-primary-action="">
        <Link className="tonightPlanEntry" href="/plan" prefetch={false}>
          <span className="tonightPlanEntryTitle">{drafting ? "Continue planning" : "Plan your pub crawl"}</span>
        </Link>
      </div>
    );
  }
  return (
    <section className="tonightSection" aria-labelledby="tonight-your-plans-title">
      <h2 className="tonightSectionTitle" id="tonight-your-plans-title">Your plans</h2>
      {visible.length ? (
        <ul className="tonightGlassList">
          {visible.map((plan, index) => index === 0
            ? <LeadPlanRow key={plan.id} plan={plan} nowMs={nowMs} />
            : <PlanRow key={plan.id} plan={plan} nowMs={nowMs} />)}
        </ul>
      ) : null}
      <div data-primary-action="">
        <Link className="tonightPlanEntry" href="/plan" prefetch={false}>
          <span className="tonightPlanEntryTitle">{drafting ? "Continue planning" : "Plan your pub crawl"}</span>
        </Link>
      </div>
    </section>
  );
}
