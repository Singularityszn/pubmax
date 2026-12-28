"use client";

// One Visit Report surface for every venue page. It reads individual,
// contributor-attributed accounts newest first and opens one compact composer.
// A row is a claim about one dated visit, never a score or verified venue fact.

import { NOISE_LABELS } from "@/lib/noiseNote";
import { Fragment, useEffect, useState } from "react";

import ContributionLink from "@/components/social/ContributionLink";
import { readProviderAccountRevision } from "@/lib/authProviderRevision";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  useAccountScopedDraft,
  useContributionGate,
} from "@/components/identity/ContributionGateDialog";
import {
  accountComposerAuth,
  sameAccountAuth,
  type AccountAuthSnapshot,
} from "@/lib/accountBoundFetch";
import {
  BUSYNESS_VALUES,
  earliestVisitedAt,
  latestVisitedAt,
  recentPalVisits,
  MAX_VISIT_AGE_DAYS,
  MAX_VISIT_NOTE,
  NOISE_VALUES,
  SEATING_VALUES,
  SERVICE_WAIT_VALUES,
  type Busyness,
  type Noise,
  type Seating,
  type ServiceWait,
  type VisitReportDTO,
  type VisitReportReadStatus,
} from "@/lib/visitReports";

import {
  fetchVisitReports,
  postVisitReport,
  reportVisitReport,
  type VisitReportVenueRead,
} from "./visitReportsClient";

import "./visitReports.css";

/** Newest accounts shown on the Overview peek before Lore owns the full lane. */
const VISIT_REPORT_PEEK_LIMIT = 2;

type VisitReportPanelMode = "full" | "peek" | "pal";

export type VisitReportPanelProps = {
  venueId: string;
  venueName: string;
  onEmptyChange?: (empty: boolean) => void;
  /**
   * False while the panel is mounted but out of view (a tab the viewer hasn't
   * opened). It defers the venue read until the surface is first looked at; it
   * never unmounts, so a half-written account survives a trip to another tab.
   */
  active?: boolean;
  /**
   * "peek" is the Overview read-only strip (newest one or two accounts, or an
   * honest empty/degraded line). "full" keeps the Story/Lore composer + list.
   */
  mode?: VisitReportPanelMode;
  /**
   * Opens the full Visit Report surface on Lore. Peek mode only; Overview
   * wires this to the inspector tab switch.
   */
  onOpenFull?: () => void;
};

function visitReportComposerMode(
  open: boolean,
  accountId: string | null,
): "open" | "closed" | "sign_in_required" {
  if (!accountId) return "sign_in_required";
  return open ? "open" : "closed";
}

function visitReportComposerLabel(
  mode: ReturnType<typeof visitReportComposerMode>,
  compactEmpty: boolean,
): string {
  if (mode === "sign_in_required") {
    return compactEmpty ? "Sign in to write a visit" : "Sign in to contribute";
  }
  return compactEmpty ? "Write a visit" : "Write yours";
}

function visitReadIsEmpty(read: VisitReportVenueRead | null): boolean {
  return read?.status === "ready" && read.reports.length === 0;
}

/** Empty-list copy for a finished venue read. Degraded never collapses to "no visits". */
function visitReportEmptyCopy(status: VisitReportReadStatus, mode: VisitReportPanelMode): string {
  if (mode === "pal" && status === "ready") return "No recent notes about noise or seating in the last two visits.";
  if (status === "ready") {
    return "No visits have been written up here yet.";
  }
  return "We couldn't check the visit notes here just now.";
}

/** Peek keeps the newest one or two; the full lane lists every returned account. */
function visitReportsForPanel(
  reports: VisitReportDTO[],
  mode: VisitReportPanelMode,
  now: Date,
): VisitReportDTO[] {
  if (mode === "pal") return recentPalVisits(reports, now);
  return mode === "peek" ? reports.slice(0, VISIT_REPORT_PEEK_LIMIT) : reports;
}

function visitReportPeekAffordanceLabel(
  read: VisitReportVenueRead | null,
): string {
  if (read === null) return "Open Lore";
  if (read.reports.length > 0) return "More on Lore";
  if (read.status === "ready") return "Write yours on Lore";
  return "Open Lore";
}

const BUSYNESS_LABELS: Record<Busyness, string> = {
  quiet: "Quiet",
  steady: "Steady",
  rammed: "Rammed",
};

const SEATING_LABELS: Record<Seating, string> = {
  plenty: "Plenty",
  tight: "Tight",
  standing: "Standing",
};

const SERVICE_WAIT_LABELS: Record<ServiceWait, string> = {
  quick: "Quick",
  "some-wait": "Some wait",
  long: "Long wait",
};

type VisitReportDraft = {
  visitedAt: string;
  busyness: Busyness | null;
  noise: Noise | null;
  seating: Seating | null;
  serviceWait: ServiceWait | null;
  note: string;
};

// The composer's current values: an account with no draft yet reads as a
// blank one dated today.
function composerDraft(
  draft: VisitReportDraft | null,
  latest: string,
): VisitReportDraft {
  return {
    visitedAt: draft?.visitedAt ?? latest,
    busyness: draft?.busyness ?? null,
    noise: draft?.noise ?? null,
    seating: draft?.seating ?? null,
    serviceWait: draft?.serviceWait ?? null,
    note: draft?.note ?? "",
  };
}

/** A visit account needs one observation or a note before it can post. */
function draftHasObservation(draft: VisitReportDraft): boolean {
  return (
    draft.busyness !== null ||
    draft.noise !== null ||
    draft.seating !== null ||
    draft.serviceWait !== null ||
    draft.note.trim() !== ""
  );
}

function visitDayLabel(day: string): string {
  const parsed = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return day;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

// The weekday comes from the calendar date itself. A report holds no hour,
// so nothing here may say when in the day anyone was there.
function visitWeekdayLabel(day: string): string {
  const parsed = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return day;
  const parts = new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).formatToParts(parsed);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("weekday")} ${part("day")} ${part("month")} ${part("year")}`;
}

const NOISE_SAMPLE_LIMITS =
  "Each is one person's account of that day, not a live reading, and it doesn't say what time they were there.";

function reportDetails(report: Pick<VisitReportDTO, "busyness" | "noise" | "seating" | "serviceWait">): string[] {
  return [
    report.busyness
      ? `Crowd: ${BUSYNESS_LABELS[report.busyness].toLowerCase()}`
      : "",
    report.noise ? `Noise: ${NOISE_LABELS[report.noise].toLowerCase()}` : "",
    report.seating
      ? `Seats: ${SEATING_LABELS[report.seating].toLowerCase()}`
      : "",
    report.serviceWait
      ? `Bar wait: ${SERVICE_WAIT_LABELS[report.serviceWait].toLowerCase()}`
      : "",
  ].filter(Boolean);
}

function VisitReportRow({
  report,
  flagged,
  flagging,
  onFlag,
  readOnly = false,
}: {
  report: VisitReportDTO;
  flagged: boolean;
  flagging: boolean;
  onFlag: (id: string) => void;
  /** Peek strips reader actions; the full Lore lane keeps flagging. */
  readOnly?: boolean;
}) {
  const details = reportDetails(report);
  return (
    <article className="visitReportRow">
      <p className="visitReportByline">
        <strong>@{report.handle}</strong>
        <span aria-hidden="true"> · </span>
        <time dateTime={report.visitedAt}>
          Visited {visitDayLabel(report.visitedAt)}
        </time>
      </p>
      {report.note ? <p className="visitReportAccount">{report.note}</p> : null}
      {details.length > 0 ? (
        <ul className="visitReportFacts" aria-label="What they found">
          {details.map((detail) => (
            <li key={detail}>{detail}</li>
          ))}
        </ul>
      ) : null}
      {readOnly ? null : (
        <button
          type="button"
          className="visitReportFlag"
          disabled={flagged || flagging}
          onClick={() => onFlag(report.id)}
          aria-label={`Report ${report.handle}'s visit account`}
        >
          {flagged ? "Reported" : flagging ? "Reporting…" : "Report"}
        </button>
      )}
    </article>
  );
}

function ChoiceGroup<T extends string>({
  label,
  values,
  labels,
  selected,
  onSelect,
}: {
  label: string;
  values: readonly T[];
  labels: Record<T, string>;
  selected: T | null;
  onSelect: (value: T | null) => void;
}) {
  return (
    <fieldset className="visitReportChoiceGroup">
      <legend>{label}</legend>
      <div className="visitReportChips">
        {values.map((value) => (
          <button
            key={value}
            type="button"
            className={selected === value ? "visitChip active" : "visitChip"}
            aria-pressed={selected === value}
            onClick={() => onSelect(selected === value ? null : value)}
          >
            {labels[value]}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

// A panel belongs to ONE pub, so the venue is its identity, not a prop it
// re-reads. Keying the mount means a pin switch on the map sheet drops the
// previous pub's accounts, flags, feedback line, half-typed draft and any
// in-flight write together, rather than showing them under the new pub's name.
export default function VisitReportPanel({
  venueId,
  venueName,
  active = true,
  mode = "full",
  onOpenFull,
  onEmptyChange,
}: VisitReportPanelProps) {
  return (
    <VenueVisitReports
      key={`${venueId}:${mode}`}
      venueId={venueId}
      venueName={venueName}
      active={active}
      mode={mode}
      onOpenFull={onOpenFull}
      onEmptyChange={onEmptyChange}
    />
  );
}

function VenueVisitReports({
  venueId,
  venueName,
  active = true,
  mode = "full",
  onOpenFull,
  onEmptyChange,
}: VisitReportPanelProps) {
  const peek = mode !== "full";
  const now = new Date();
  const latest = latestVisitedAt(now);
  // The composer MIRRORS the server's window (lib/visitReports); it never
  // replaces it, so a post that skips this card meets the same bound.
  const earliest = earliestVisitedAt(now);
  const { user, session, rejectedContributionAuth } = useAuth();
  const { requestContribution, contributionGateDialog } = useContributionGate();
  const [read, setRead] = useState<VisitReportVenueRead | null>(null);
  const [openAuth, setOpenAuth] = useState<AccountAuthSnapshot | null>(null);
  const [draft, setDraft, clearDraft] = useAccountScopedDraft<VisitReportDraft>(
    user?.id ?? null,
    () => ({
      visitedAt: latest,
      busyness: null,
      noise: null,
      seating: null,
      serviceWait: null,
      note: "",
    }),
  );
  const [saving, setSaving] = useState(false);
  const [flaggingId, setFlaggingId] = useState<string | null>(null);
  const [flaggedIds, setFlaggedIds] = useState<Set<string>>(() => new Set());
  const [feedback, setFeedback] = useState<{
    kind: "ok" | "error";
    text: string;
    visit?: { body: string; revision: number };
  } | null>(null);
  const composerAuth = accountComposerAuth(
    user?.id ?? null,
    session,
    rejectedContributionAuth,
  );
  const composerMode = visitReportComposerMode(
    sameAccountAuth(openAuth, composerAuth),
    composerAuth?.userId ?? null,
  );
  const composerFields = composerDraft(draft, latest);
  const { visitedAt, busyness, noise, seating, serviceWait, note } =
    composerFields;

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void Promise.resolve().then(async () => {
      const nextRead = await fetchVisitReports(venueId);
      if (cancelled) return;
      setRead(nextRead ?? { status: "degraded", reports: [] });
    });
    return () => {
      cancelled = true;
    };
  }, [active, venueId]);
  const hasDraft = draftHasObservation(composerFields);
  const activeDraft = !peek && composerMode === "open" && (hasDraft || visitedAt !== latest);
  useEffect(() => {
    onEmptyChange?.(visitReadIsEmpty(read) && !activeDraft);
  }, [onEmptyChange, read, activeDraft]);

  async function submit() {
    if (!draft || !composerAuth) return;
    if (!visitedAt) {
      setFeedback({ kind: "error", text: "Add the day you were there." });
      return;
    }
    if (visitedAt > latest || visitedAt < earliest) {
      setFeedback({
        kind: "error",
        text: `Pick the day you were there, from the last ${MAX_VISIT_AGE_DAYS} days.`,
      });
      return;
    }
    if (!hasDraft) {
      setFeedback({
        kind: "error",
        text: "Add one thing you found on the visit.",
      });
      return;
    }
    setFeedback(null);
    await requestContribution(async (auth) => {
      if (!sameAccountAuth(auth, composerAuth)) {
        return { status: "sign_in_required" };
      }
      const revision = readProviderAccountRevision();
      setSaving(true);
      try {
        const result = await postVisitReport(
          {
            venueId,
            visitedAt,
            busyness,
            noise,
            seating,
            serviceWait,
            note: note.trim(),
          },
          auth,
        );
        if (!result.ok) {
          if (result.status) {
            return { status: result.status, error: result.error };
          }
          setFeedback({ kind: "error", text: result.error });
          return;
        }
        const nextRead = await fetchVisitReports(venueId);
        setRead(nextRead ?? { status: "degraded", reports: [] });
        clearDraft();
        setOpenAuth((current) => sameAccountAuth(current, auth) ? null : current);
        setFeedback({
          kind: "ok",
          text: "Saved. Your visit is on this pub's page.",
          visit: {
            revision,
            body: [`Visited ${visitDayLabel(visitedAt)}`, ...reportDetails(composerFields)].join(" · "),
          },
        });
      } catch (error) {
        setFeedback({
          kind: "error",
          text:
            error instanceof Error
              ? error.message
              : "Couldn't save this visit just now.",
        });
      } finally {
        setSaving(false);
      }
    });
  }

  async function flag(id: string) {
    setFlaggingId(id);
    setFeedback(null);
    try {
      await reportVisitReport(id);
      setFlaggedIds((current) => new Set(current).add(id));
      setFeedback({ kind: "ok", text: "Reported for a moderator to check." });
    } catch (error) {
      setFeedback({
        kind: "error",
        text:
          error instanceof Error
            ? error.message
            : "Couldn't report this visit just now.",
      });
    } finally {
      setFlaggingId(null);
    }
  }

  const headingId = peek
    ? `visitReports-peek-${venueId}`
    : `visitReports-${venueId}`;
  const visibleReports =
    read === null ? [] : visitReportsForPanel(read.reports, mode, now);
  const compactEmpty = visitReadIsEmpty(read) && composerMode !== "open";
  // Only the accounts on screen are counted, so the peek speaks for its own
  // rows and never for the venue's whole lane.
  const noiseReports = visibleReports.filter((report) => Boolean(report.noise));

  return (
    <section
      className={peek ? "visitReportPanel visitReportPanel--peek" : "visitReportPanel"}
      aria-labelledby={compactEmpty ? undefined : headingId}
      aria-label={compactEmpty ? "Visit reports" : undefined}
    >
      <div className="visitReportHead">
        {!compactEmpty ? <div>
          <span className="visitReportLabel">On the night</span>
          <h3 id={headingId} className="visitReportTitle">
            Visits, written up
          </h3>
        </div> : null}
        {peek ? (
          onOpenFull ? (
            <button
              type="button"
              className="visitReportOpen"
              onClick={onOpenFull}
            >
              {visitReportPeekAffordanceLabel(read)}
            </button>
          ) : null
        ) : composerMode !== "open" ? (
          <button
            type="button"
            className="visitReportOpen"
            onClick={() => {
              void requestContribution((auth) => {
                if (!sameAccountAuth(auth, composerAuth)) {
                  return { status: "sign_in_required" };
                }
                setOpenAuth(auth);
              });
            }}
          >
            {visitReportComposerLabel(composerMode, compactEmpty)}
          </button>
        ) : null}
      </div>

      {read === null ? (
        <p className="visitReportEmpty" role="status">
          Checking visit notes.
        </p>
      ) : visibleReports.length > 0 ? (
        <>
          <div
            className="visitReportNoise"
            role="note"
            aria-label="Could you hear each other?"
          >
            {noiseReports.length > 0 ? (
              <>
                <p>
                  {noiseReports.length} of the visit accounts shown here{" "}
                  {noiseReports.length === 1 ? "mentions" : "mention"} noise.
                </p>
                <p>
                  {"Visits with a noise note: "}
                  {noiseReports.map((report, index) => (
                    <Fragment key={report.id}>
                      {index > 0 ? ", " : null}
                      <time dateTime={report.visitedAt}>
                        {visitWeekdayLabel(report.visitedAt)}
                      </time>
                    </Fragment>
                  ))}
                  .
                </p>
                <p>{NOISE_SAMPLE_LIMITS}</p>
              </>
            ) : (
              <p>None of the visit accounts shown here mention noise.</p>
            )}
          </div>
          <div className="visitReportList">
            {visibleReports.map((report) => (
              <VisitReportRow
                key={report.id}
                report={report}
                flagged={flaggedIds.has(report.id)}
                flagging={flaggingId === report.id}
                onFlag={(id) => void flag(id)}
                readOnly={peek}
              />
            ))}
          </div>
        </>
      ) : read.status === "degraded" || (peek && !onOpenFull) ? (
        <p className="visitReportEmpty">{visitReportEmptyCopy(read.status, mode)}</p>
      ) : null}

      {!peek && composerMode === "open" ? (
        <div className="visitReportCard">
          <div className="visitReportCardHead">
            <div>
              <span className="visitReportCardTitle">
                What was {venueName} like?
              </span>
              <p>Pick what you saw. Add one short line if it helps.</p>
            </div>
            <button
              type="button"
              className="visitReportDismiss"
              aria-label="Close visit report"
              onClick={() => setOpenAuth(null)}
            >
              ×
            </button>
          </div>

          <label className="visitReportDate">
            <span>When were you there?</span>
            <input
              type="date"
              value={visitedAt}
              min={earliest}
              max={latest}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  visitedAt: event.target.value,
                }))
              }
            />
            <small>Visits from the last {MAX_VISIT_AGE_DAYS} days.</small>
          </label>

          <ChoiceGroup
            label="How busy?"
            values={BUSYNESS_VALUES}
            labels={BUSYNESS_LABELS}
            selected={busyness}
            onSelect={(value) =>
              setDraft((current) => ({ ...current, busyness: value }))
            }
          />
          <ChoiceGroup
            label="Could you hear each other?"
            values={NOISE_VALUES}
            labels={NOISE_LABELS}
            selected={noise}
            onSelect={(value) =>
              setDraft((current) => ({ ...current, noise: value }))
            }
          />
          <ChoiceGroup
            label="Finding a seat?"
            values={SEATING_VALUES}
            labels={SEATING_LABELS}
            selected={seating}
            onSelect={(value) =>
              setDraft((current) => ({ ...current, seating: value }))
            }
          />
          <ChoiceGroup
            label="Wait at the bar?"
            values={SERVICE_WAIT_VALUES}
            labels={SERVICE_WAIT_LABELS}
            selected={serviceWait}
            onSelect={(value) =>
              setDraft((current) => ({ ...current, serviceWait: value }))
            }
          />

          <label className="visitReportNoteWrap">
            <span>One short account</span>
            <textarea
              className="visitReportNote"
              value={note}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  note: event.target.value.slice(0, MAX_VISIT_NOTE),
                }))
              }
              maxLength={MAX_VISIT_NOTE}
              rows={3}
              placeholder="What did you find when you walked in?"
            />
            <small>{MAX_VISIT_NOTE - note.length} characters left</small>
          </label>

          <button
            type="button"
            className="visitReportSubmit"
            onClick={() => void submit()}
            disabled={saving}
          >
            {saving ? "Saving…" : "Add visit account"}
          </button>
          <p className="visitReportTrust">
            This is your account of one visit. It is shown with your handle and
            the day, not as a checked fact about the pub.
          </p>
        </div>
      ) : null}

      {feedback ? (
        <p
          className={
            feedback.kind === "error" ? "visitReportError" : "visitReportOk"
          }
          role={feedback.kind === "error" ? "alert" : "status"}
        >
          {feedback.text}
        </p>
      ) : null}
      {feedback?.visit ? <ContributionLink revision={feedback.visit.revision}
        seed={{ body: feedback.visit.body, venueId, venueName }} /> : null}
      {contributionGateDialog}
    </section>
  );
}
