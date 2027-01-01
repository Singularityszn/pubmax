import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronLeft, ChevronRight, ImagePlus, Send } from "lucide-react";
import type { ChangeEvent } from "react";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { type AlbumPerson, type AlbumPhoto, plural } from "@/lib/nightAlbum";
import { PROFILE_IMAGE_PICKER_ACCEPT } from "@/lib/profileImagePicker";

import AlbumImage from "./AlbumImage";

/** The key names this file, so a second try after a lost answer lands once. */
export type AlbumUpload = { file: File; key: string };

/** Show or hide your photos, and add more. */
export function OwnPhotos({ mine, busy, onDecide, onFiles }: {
  mine: AlbumPhoto[];
  busy: boolean;
  onDecide: (photos: AlbumPhoto[], status: "approved" | "withdrawn") => void;
  onFiles: (uploads: AlbumUpload[]) => void;
}) {
  const shown = mine.filter((photo) => photo.shown).length;
  function chooseFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    onFiles(files.map((file) => ({ file, key: crypto.randomUUID() })));
  }
  return (
    <div className="nightAlbum__own">
      {mine.length ? (
        <button type="button" role="switch" className="nightAlbum__switch" aria-checked={shown === mine.length} disabled={busy}
          onClick={() => shown === mine.length ? onDecide(mine, "withdrawn") : onDecide(mine.filter((item) => !item.shown), "approved")}>
          <i aria-hidden="true" />
          <span><strong>{shown === mine.length ? `Everyone here can see my ${plural(mine.length, "photo")}` : `Show everyone here my ${plural(mine.length, "photo")}`}</strong>
            <small>{shown && shown < mine.length ? `${shown} of ${mine.length} shown so far.` : "The host can also use them in the recap."}</small></span>
        </button>
      ) : null}
      <label className="nightAlbum__pick" data-busy={busy || undefined}>
        <ImagePlus size={ICON_SIZE.inline} aria-hidden="true" /><span>{busy ? "Saving..." : "Add photos"}</span>
        <input className="sr-only" type="file" multiple disabled={busy} accept={PROFILE_IMAGE_PICKER_ACCEPT} onChange={chooseFiles} />
      </label>
    </div>
  );
}

/** One photo, large, with the choices its owner has. */
export function PhotoViewer({ photo, index, total, canShow, busy, onStep, onShow, onRemove, onShare }: {
  photo: AlbumPhoto;
  index: number;
  total: number;
  canShow: boolean;
  busy: boolean;
  onStep: (offset: number) => void;
  onShow: () => void;
  onRemove: () => void;
  onShare: () => void;
}) {
  return (
    <div className="nightAlbum__viewer" onKeyDown={(event) => {
      if (event.key === "ArrowLeft") onStep(-1);
      else if (event.key === "ArrowRight") onStep(1);
    }}>
      <AlbumImage photo={photo} className="nightAlbum__full" sizes="(max-width: 640px) 100vw, 560px" />
      {photo.venueName || photo.caption ? <p>{photo.venueName ? <strong>{photo.venueName}</strong> : null}{photo.caption}</p> : null}
      <div className="nightAlbum__steps">
        <IconButton type="button" aria-label="Previous photo" disabled={index === 0} onClick={() => onStep(-1)}><ChevronLeft size={20} aria-hidden="true" /></IconButton>
        <span aria-live="polite">{index + 1} of {total}</span>
        <IconButton type="button" aria-label="Next photo" disabled={index === total - 1} onClick={() => onStep(1)}><ChevronRight size={20} aria-hidden="true" /></IconButton>
      </div>
      {photo.mine ? (
        <div className="nightAlbum__own">
          {photo.shown && !canShow ? <Button variant="secondary" type="button" disabled={busy} onClick={onRemove}>Remove from recap</Button> : null}
          {photo.shown || !canShow ? null : <Button variant="secondary" type="button" disabled={busy} onClick={onShow}>Show everyone here</Button>}
          {photo.url ? <Button type="button" disabled={busy} onClick={onShare}><Send size={16} aria-hidden="true" />Share photo</Button> : null}
        </div>
      ) : null}
    </div>
  );
}

/** Every photo this viewer may see, under the person who added it. */
export function PeoplePhotos({ people, onOpen }: { people: AlbumPerson[]; onOpen: (id: string) => void }) {
  return (
    <div className="nightAlbum__people">
      {people.map((person) => (
        <section key={person.key} aria-label={person.name}>
          <h3>{person.name}<span>{person.photos.length ? plural(person.photos.length, "photo") : "No photos yet"}</span></h3>
          {person.photos.length ? (
            <ul>
              {person.photos.map((item, index) => (
                <li key={item.id}>
                  <button type="button" aria-label={`Open photo ${index + 1} from ${person.name}`} onClick={() => onOpen(item.id)}>
                    <AlbumImage photo={item} sizes="180px" />
                    {item.mine && !item.shown ? <small>Only you</small> : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ))}
    </div>
  );
}
