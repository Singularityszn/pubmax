"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import ProfileCoverImage from "@/components/profile/ProfileCoverImage";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { displayHandle } from "@/lib/handleDisplay";
import { profileCoverUrls } from "@/lib/profileCovers";
import { normalizeHandle, type PublicProfile } from "@/lib/profiles";
import {
  SOCIAL_REPORT_REASON_LABELS,
  SOCIAL_REPORT_REASONS,
  type SocialReportReason,
} from "@/lib/socialInteractions";

import "@/components/social/reportPerson.css";

// "Report this person" (launch plan P0 item 6): on a profile and on the crew
// page. On a profile it also reports the person's photo or a cover photo. A
// report goes to the moderators' queue (/admin) and nowhere else: the person is
// not told, and it changes nothing until a moderator acts. It is not a block;
// the folded Mute or block control beside it is the viewer's own choice. A
// signed-out viewer, or a viewer looking at themselves, sees nothing.

const FAILED = "Couldn't send that report. Try again.";
const SENT = "Reported. A moderator reads every report.";

type ProfilePhotos = Pick<PublicProfile, "avatarUrl" | "coverUrl" | "coverUrls">;

type ReportTarget = {
  key: string;
  label: string;
  question: string;
  coverUrl?: string;
  url: string;
  body: Record<string, string>;
};

function personTarget(handle: string): ReportTarget {
  return {
    key: handle,
    label: displayHandle(handle),
    question: `What happened with ${displayHandle(handle)}? A moderator reads it. They are not told who sent it.`,
    url: "/api/social/interactions",
    body: { action: "report", kind: "profile", targetHandle: handle },
  };
}

function photoTargets(handle: string, photos: ProfilePhotos): ReportTarget[] {
  const base = `/api/profiles/${encodeURIComponent(handle)}`;
  const covers = profileCoverUrls(photos);
  const photo = (label: string, url: string, coverUrl?: string): ReportTarget => ({
    key: url,
    label,
    question: `What's wrong with ${coverUrl ? "" : "their "}${label.toLowerCase()}? A moderator reads it. ${displayHandle(handle)} is not told who sent it.`,
    coverUrl,
    url,
    body: {},
  });
  return [
    ...(photos.avatarUrl ? [photo("Profile photo", `${base}/avatar/report`)] : []),
    // A cover from the list is reported by the generation that ends its path.
    // A profile with only the older single cover has no list to name it in.
    ...covers.map((url, index) => photo(
      covers.length > 1 ? `Cover photo ${index + 1}` : "Cover photo",
      photos.coverUrls?.length
        ? `${base}/covers/${encodeURIComponent(url.slice(url.lastIndexOf("/") + 1))}/report`
        : `${base}/cover/report`,
      covers.length > 1 ? url : undefined,
    )),
  ];
}

export default function ReportPerson({
  handles,
  viewerHandle,
  photos,
}: {
  /** The people this control can report. One handle reports them directly. */
  handles: readonly string[];
  viewerHandle?: string | null;
  /** The photos on that one person's profile, which can be reported too. */
  photos?: ProfilePhotos | null;
}): React.JSX.Element | null {
  const { user, handle: authHandle } = useAuth();
  const viewer = normalizeHandle(authHandle ?? "") || normalizeHandle(viewerHandle ?? "");
  const people = [...new Set(handles.map((handle) => normalizeHandle(handle)).filter(Boolean))]
    .filter((handle) => handle !== viewer);
  const [opened, setOpened] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  if (!user || people.length === 0) return null;
  const person = people.length === 1 ? people[0] : null;
  const targets = [
    ...people.map(personTarget),
    ...(person && photos ? photoTargets(person, photos) : []),
  ];
  const only = targets.length === 1 ? targets[0] : null;
  const target = only ?? targets.find((candidate) => candidate.key === picked) ?? null;
  const pickPrompt = person ? "What do you want to report?" : "Who do you want to report?";

  async function report({ url, body }: ReportTarget, reason: SocialReportReason) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await authedActionFetch(url, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, reason }),
      }, { requiresIdentity: true });
      if (!response.ok) {
        const answer: unknown = await response.json().catch(() => null);
        setError(offlineOrMessage(errorMessageFrom(answer, FAILED)));
        return;
      }
      setNotice(SENT);
      setPicked(null);
    } catch {
      setError(offlineOrMessage(FAILED));
    } finally {
      setBusy(false);
    }
  }

  return (
    <details
      className="reportPerson"
      onToggle={(event) => {
        if (event.currentTarget.open) setOpened(true);
      }}
    >
      <summary className="pressable">
        {person ? `Report ${displayHandle(person)}` : "Report someone"}
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <div className="reportPerson__body">
        {target ? (
          <>
            <p>{target.question}</p>
            <div className="reportPerson__choices" role="group" aria-label={`Why you are reporting ${target.label}`}>
              {SOCIAL_REPORT_REASONS.map((reason) => (
                <button
                  key={reason}
                  type="button"
                  className="reportPerson__action"
                  disabled={busy}
                  onClick={() => void report(target, reason)}
                >
                  {SOCIAL_REPORT_REASON_LABELS[reason]}
                </button>
              ))}
              {only ? null : (
                <button
                  type="button"
                  className="reportPerson__action"
                  data-tone="quiet"
                  disabled={busy}
                  onClick={() => {
                    setError("");
                    setPicked(null);
                  }}
                >
                  {person ? "Back" : "Someone else"}
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <p>{pickPrompt}</p>
            <div className="reportPerson__choices" role="group" aria-label={pickPrompt}>
              {targets.map((candidate) => (
                <button
                  key={candidate.key}
                  type="button"
                  className="reportPerson__action"
                  disabled={busy}
                  onClick={() => {
                    setNotice("");
                    setPicked(candidate.key);
                  }}
                >
                  {candidate.coverUrl ? (
                    // A closed <details> still mounts its children, and each
                    // cover downloads at full size when it mounts.
                    opened ? (
                      <ProfileCoverImage
                        src={candidate.coverUrl}
                        alt=""
                        className="reportPerson__cover"
                        width={72}
                        height={24}
                      />
                    ) : <span className="reportPerson__cover" aria-hidden="true" />
                  ) : null}
                  {candidate.label}
                </button>
              ))}
            </div>
          </>
        )}
        {notice ? <p role="status">{notice}</p> : null}
        {error ? (
          <p className="reportPerson__error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </details>
  );
}
