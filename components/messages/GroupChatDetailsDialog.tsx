"use client";

import dynamic from "next/dynamic";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { GROUP_TITLE_MAX, type GroupDetailsAction } from "@/lib/messageGroupThread";
import { announceInboxArrival } from "@/lib/messagesRealtime";
import { PROFILE_IMAGE_PICKER_ACCEPT, profileImageCropTarget } from "@/lib/profileImagePicker";
import { discardBody } from "@/lib/responseBody";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";

import "./messageThreadActions.css";

const Cropper = dynamic(() => import("@/components/profile/ProfileImageCropper"));
const CROP_TARGET = { ...profileImageCropTarget("avatar"), nounLower: "group photo" };

export default function GroupChatDetailsDialog({
  conversationId, handle, title, hasPhoto, onClose, onSaved, onRefusal,
}: {
  conversationId: string;
  handle: string;
  title: string | null;
  hasPhoto: boolean;
  onClose: () => void;
  onSaved: () => void;
  onRefusal: (payload: unknown) => boolean;
}) {
  const headingId = useId();
  const card = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [name, setName] = useState(title ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [cropping, setCropping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [photoPresent, setPhotoPresent] = useState<boolean | null>(null);
  const displayedPhoto = photoPresent ?? hasPhoto;
  useFocusTrap(true, card);
  useDismissOnEscape(!busy && !cropping, file ? () => setFile(null) : onClose);
  useEffect(() => {
    card.current?.focus({ preventScroll: true });
    return () => controller.current?.abort();
  }, []);

  async function save(action: GroupDetailsAction, cropped?: File) {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const post = JSON.stringify({ action, handle, ...(action === "rename-group" ? { title: name } : {}) });
      const form = new FormData();
      if (cropped) {
        form.append("post", post);
        form.append("photo", cropped);
      }
      const response = await authedActionFetch(
        `/api/messages/${encodeURIComponent(conversationId)}`,
        { method: "POST", signal: request.signal, ...(cropped
          ? { body: form }
          : { body: post, headers: { "content-type": "application/json" } }) },
        { requiresIdentity: true },
      );
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        if (request.signal.aborted) return;
        if (onRefusal(payload)) onClose();
        else setError(errorMessageFrom(payload, "Couldn't save the group details. Try again."));
        return;
      }
      discardBody(response);
      if (request.signal.aborted) return;
      announceInboxArrival(handle);
      onSaved();
      if (action === "rename-group") {
        onClose();
      } else {
        setPhotoPresent(action === "set-group-photo");
        setFile(null);
        setNotice(action === "set-group-photo" ? "Group photo saved." : "Group photo removed.");
        card.current?.focus({ preventScroll: true });
      }
    } catch {
      if (!request.signal.aborted) setError(offlineOrMessage("Couldn't save the group details. Try again."));
    } finally {
      controller.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return createPortal(
    <div className="messageConfirmOverlay" onClick={(event) => {
      if (event.target !== event.currentTarget || busy || cropping) return;
      if (file) setFile(null);
      else onClose();
    }}>
      <div ref={card} className="messageConfirmCard groupDetailsCard" role="dialog" aria-modal="true" aria-labelledby={headingId} tabIndex={-1}>
        <h2 className="messageConfirmTitle" id={headingId}>{file ? "Crop group photo" : "Edit group details"}</h2>
        {file ? (
          <Cropper target={CROP_TARGET} file={file} busy={busy} onBusyChange={setCropping}
            onCancel={() => { setFile(null); setError(""); }} onCropped={(cropped) => void save("set-group-photo", cropped)} />
        ) : (
          <form onSubmit={(event) => { event.preventDefault(); void save("rename-group"); }}>
            <label className="groupDetailsName">
              Group name
              <input value={name} onChange={(event) => setName(event.target.value)} maxLength={GROUP_TITLE_MAX * 2} disabled={busy} />
            </label>
            <input ref={picker} type="file" accept={PROFILE_IMAGE_PICKER_ACCEPT} hidden onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setError("");
              setNotice("");
              event.target.value = "";
            }} />
            <div className="messageConfirmActions">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => picker.current?.click()}>
                {displayedPhoto ? "Replace group photo" : "Add group photo"}
              </Button>
              {displayedPhoto ? (
                <Button type="button" variant="secondary" disabled={busy} onClick={() => void save("remove-group-photo")}>Remove photo</Button>
              ) : null}
            </div>
            <div className="messageConfirmActions">
              <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>Close</Button>
              <Button type="submit" disabled={busy || !name.trim() || name.trim() === title}>Save name</Button>
            </div>
          </form>
        )}
        {error ? <p className="messageConfirmError" role="alert">{error}</p> : null}
        {notice ? <p className="messageConfirmLine" role="status">{notice}</p> : null}
      </div>
    </div>, document.body,
  );
}
