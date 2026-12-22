import { Camera, Images } from "lucide-react";
import { useRef } from "react";

import { Button } from "@/components/ui/button";
import { useFocusHandoff } from "@/components/ui/useFocusHandoff";
import { pickNativePhoto, type NativePhotoSource } from "@/lib/nativeCamera";
import { isNativeApp } from "@/lib/nativePlatform";
import { PHOTO_ACCEPT } from "@/lib/pintDropReceipt";

import "./photoChoice.css";

type PhotoChoiceProps = {
  /** What the photo shows, as the button names say it: "the bill at The Test Arms". */
  subject: string;
  /** Why the photo is asked for. Shown until there is one. */
  why: string;
  /** What the row says once the photo is in, or null while there is none. */
  ready: string | null;
  previewUrl?: string;
  disabled?: boolean;
  testId: string;
  onPhoto: (file: File) => void;
  onRemove: () => void;
  onProblem: (message: string) => void;
};

/**
 * The one way to add a photo to a price: take it, or choose a saved one.
 *
 * TWO CONTROLS, because no single file input offers both on every phone. With
 * `capture` an iPhone hides the photo library. Without it Chrome on Android 13
 * and later opens a photo picker that has no camera.
 */
export function PhotoChoice({
  subject,
  why,
  ready,
  previewUrl,
  disabled = false,
  testId,
  onPhoto,
  onRemove,
  onProblem,
}: PhotoChoiceProps) {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const libraryInputRef = useRef<HTMLInputElement>(null);
  const { targetRef, press } = useFocusHandoff<HTMLButtonElement>();

  async function open(source: NativePhotoSource) {
    if (!isNativeApp()) {
      (source === "camera" ? cameraInputRef : libraryInputRef).current?.click();
      return;
    }
    const pick = await pickNativePhoto("pint", source);
    if (pick.outcome === "chosen") onPhoto(pick.file);
    else if (pick.outcome !== "cancelled") onProblem(pick.message);
  }

  function take(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (file) onPhoto(file);
    input.value = "";
  }

  if (ready) {
    return (
      <div key="ready" className="photoChoiceReady" data-testid={testId}>
        {previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={previewUrl} alt={`Preview of ${subject}`} width={56} height={56} decoding="async" />
        ) : null}
        <span className="photoChoiceReadyName">{ready}</span>
        <Button
          ref={targetRef}
          type="button"
          variant="secondary"
          shape="pill"
          disabled={disabled}
          aria-label={`Remove the photo of ${subject}`}
          onClick={(event) => press(event, onRemove)}
        >
          Remove
        </Button>
      </div>
    );
  }

  return (
    <div key="empty" className="photoChoice" role="group" aria-label={`Photo of ${subject}`} data-testid={testId}>
      <p className="photoChoiceWhy">{why}</p>
      <div className="photoChoiceActions">
        <input
          ref={cameraInputRef}
          className="photoChoiceInput"
          type="file"
          accept="image/*"
          // eslint-disable-next-line no-restricted-syntax -- this is the camera button, with the saved photos beside it
          capture="environment"
          tabIndex={-1}
          aria-hidden="true"
          data-photo-source="camera"
          onChange={(event) => take(event.currentTarget)}
        />
        <Button
          type="button"
          variant="secondary"
          shape="pill"
          className="photoChoiceCamera"
          disabled={disabled}
          aria-label={`Take a photo of ${subject}`}
          onClick={(event) => press(event, () => void open("camera"))}
        >
          <Camera size={16} aria-hidden="true" />
          Take a photo
        </Button>
        <input
          ref={libraryInputRef}
          className="photoChoiceInput"
          type="file"
          accept={PHOTO_ACCEPT}
          tabIndex={-1}
          aria-hidden="true"
          data-photo-source="library"
          onChange={(event) => take(event.currentTarget)}
        />
        <Button
          ref={targetRef}
          type="button"
          variant="secondary"
          shape="pill"
          disabled={disabled}
          aria-label={`Choose a saved photo of ${subject}`}
          onClick={(event) => press(event, () => void open("library"))}
        >
          <Images size={16} aria-hidden="true" />
          Choose a saved photo
        </Button>
      </div>
    </div>
  );
}
