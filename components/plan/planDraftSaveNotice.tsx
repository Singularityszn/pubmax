import { FriendPlanRecipients } from "@/components/plan/FriendPlanRecipients";

export type ComposerDraftSaveFailure = "all" | "route" | "route-details" | "description" | "request" | null;

const SAVE_FAILURES: Record<Exclude<ComposerDraftSaveFailure, null>, string> = {
  all: "Couldn't save your changes on this device. Keep this page open.",
  route: "Couldn't save your route on this device. Keep this page open.",
  "route-details": "Saved your stops, but not the route details or first pub. Keep this page open.",
  request: "Couldn't save your plan on this device. Keep this page open.",
  description: "Couldn't save your description on this device. Keep this page open.",
};

export function planDraftSaveNotice({ failure, descriptionMissing, friendDraftKey, startTime }: {
  failure: ComposerDraftSaveFailure;
  descriptionMissing: boolean;
  friendDraftKey: string | undefined;
  startTime: string;
}) {
  if (!failure && !descriptionMissing && !friendDraftKey) return null;
  return <>
    {friendDraftKey ? <FriendPlanRecipients draftKey={friendDraftKey} startTime={startTime} /> : null}
    {failure ? <p className="planComposer__error" role="alert">{SAVE_FAILURES[failure]}</p> : null}
    {descriptionMissing ? <p className="planComposer__error" role="alert">Couldn&apos;t load your description. Enter it again.</p> : null}
  </>;
}
