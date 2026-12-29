import type { PhotoView } from "../shared/contract.ts";
import { cameraName } from "../shared/raw.ts";
import { formatName } from "./raw-state.ts";

/** Megapixels to one decimal: 3000 × 2000 is "6.0". */
export const megapixels = (width: number, height: number) => ((width * height) / 1e6).toFixed(1);

function Facts({ photo }: { photo: PhotoView }) {
  const { format, width, height, bits } = photo;
  return (
    <dl className="facts">
      {format && <div><dt>Format</dt><dd>{formatName(format, photo.name)}</dd></div>}
      {photo.raw && <div><dt>Camera</dt><dd>{cameraName(photo.raw.camera)}</dd></div>}
      {width !== null && height !== null && (
        <>
          <div><dt>Size</dt><dd>{`${width} × ${height} px`}</dd></div>
          <div><dt>Megapixels</dt><dd>{megapixels(width, height)}</dd></div>
        </>
      )}
      {bits !== null && <div><dt>Bit depth</dt><dd>{`${bits}-bit`}</dd></div>}
      <div><dt>Colour profile</dt><dd>{photo.profile ?? "sRGB (no profile in the file)"}</dd></div>
    </dl>
  );
}

/**
 * What the photo is, or why it can't be used: the info panel's content, also the Retouch panel's "Photo info" section.
 * Find… is offered when `onFind` is given.
 */
export function PhotoDetails({ photo, onFind }: { photo: PhotoView; onFind: ((photoId: string) => void) | null }) {
  return (
    <>
      <header>
        <h2 className="info-name">{photo.name}</h2>
        <p className="info-folder">{photo.folder}</p>
      </header>
      {photo.fromLightroom && <p className="tag">From Lightroom</p>}
      {photo.status === "ready" && <Facts photo={photo} />}
      {photo.status === "reading" && (
        <div className="info-state">
          <p role="status">Reading…</p>
          {photo.message && <p className="muted">{photo.message}</p>}
        </div>
      )}
      {photo.status === "refused" && <p className="problem">{photo.message}</p>}
      {photo.status === "missing" && (
        <div className="info-state">
          <p className="problem">{photo.message}</p>
          {onFind && <button type="button" className="button" onClick={() => onFind(photo.id)}>Find…</button>}
        </div>
      )}
    </>
  );
}

/** The right-hand panel on the grid: what the photo is, or why it can't be used. Find… is offered when `onFind` is given. */
export function PhotoInfo({ photo, selected, onFind, onRaw }: { photo: PhotoView | null; selected: number; onFind: ((photoId: string) => void) | null; onRaw?: () => void }) {
  const many = selected > 1 ? <p className="muted">{`${selected} photos selected`}</p> : null;
  if (!photo) {
    return (
      <aside className="info" aria-label="Photo info">
        {many ?? <p className="muted">Select a photo to see its details.</p>}
      </aside>
    );
  }
  return (
    <aside className="info" aria-label="Photo info">
      <PhotoDetails photo={photo} onFind={onFind} />
      {onRaw && <button type="button" className="button raw-session-action" onClick={onRaw}>Camera RAW <span aria-hidden="true">›</span></button>}
      {many}
    </aside>
  );
}
