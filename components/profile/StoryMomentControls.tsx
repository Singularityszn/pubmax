import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { StoryWorkspace } from "@/lib/nightAlbum";

export default function StoryMomentControls({ moment, draft, published, saving, onConsent, onSaveAlt }: {
  moment: StoryWorkspace["moments"][number];
  draft: boolean;
  published: boolean;
  saving: boolean;
  onConsent: (id: string, choice: "approved" | "withdrawn") => void;
  onSaveAlt: (id: string, description: string) => void;
}) {
  const [description, setDescription] = useState<string>();
  const altText = description ?? moment.altText ?? "";
  // A host's own published photo may never have needed an explicit approval.
  const withdraw = published || moment.consent === "approved";
  return (
    <>
      {draft || published ? (
        <Button variant="secondary" type="button" disabled={saving}
          onClick={() => onConsent(moment.id, withdraw ? "withdrawn" : "approved")}>
          {published ? "Remove from recap" : withdraw ? "Withdraw approval" : "Approve for recap"}
        </Button>
      ) : null}
      {moment.hasPhoto ? (
        <div className="memoryMomentAlt">
          <label>
            <span>
              Photo description
              {moment.altTextConfirmed
                ? <small className="memoryMomentAlt__ok"> · confirmed</small>
                : <small className="memoryMomentAlt__todo"> · needed to publish</small>}
            </span>
            <textarea value={altText} onChange={(event) => setDescription(event.currentTarget.value)}
              maxLength={200} rows={2} disabled={saving}
              placeholder="Describe the photo for someone who cannot see it." />
          </label>
          <Button variant="secondary" type="button" disabled={saving} onClick={() => onSaveAlt(moment.id, altText)}>
            Save description
          </Button>
        </div>
      ) : null}
    </>
  );
}
