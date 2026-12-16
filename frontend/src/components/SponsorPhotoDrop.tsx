/**
 * Aceternity-style "File Upload" zone for the optional sponsor profile picture (PLAN §8 P3).
 * A copy of admin/ui/FileDropzone's look built with CSS only, because `motion/react` must stay in
 * the /admin chunk. The whole zone is the label of a visually hidden (still focusable) file input,
 * so click, keyboard and screen readers work without script tricks; drag-and-drop is the extra on
 * pointer devices. The icon tile lifts off its dashed outline on fine-pointer hover or drag.
 */
import { useState, type DragEvent, type RefObject } from 'react';
import { Upload } from 'lucide-react';

interface Props {
  /** Id of the file input. */
  id: string;
  /** Parent-owned ref, so focus-return after removing a picture works. */
  inputRef?: RefObject<HTMLInputElement | null>;
  accept: string;
  /** Called with the picked/dropped file; the parent validates it and opens the cropper. */
  onFile: (file: File | null | undefined) => void;
  disabled?: boolean;
  /** Decoding the picked file before the cropper opens. */
  preparing?: boolean;
  invalid?: boolean;
  /** Id of the external field label. */
  labelId: string;
  /** Id of the zone title (live "drop here" state). */
  stateId: string;
  /** Id of the format hint. */
  hintId: string;
  /** Id of the error line, when one is shown. */
  errorId?: string;
}

export function SponsorPhotoDrop({
  id,
  inputRef,
  accept,
  onFile,
  disabled,
  preparing,
  invalid,
  labelId,
  stateId,
  hintId,
  errorId,
}: Props) {
  const [drag, setDrag] = useState(false);
  const off = Boolean(disabled);
  const dropping = drag && !off;

  const onDragOver = (event: DragEvent<HTMLLabelElement>) => {
    if (off) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    if (!drag) setDrag(true);
  };

  return (
    <label
      htmlFor={id}
      className="sp-photo-zone"
      data-drag={dropping || undefined}
      data-disabled={off || undefined}
      onDragOver={onDragOver}
      onDragEnter={onDragOver}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrag(false);
      }}
      onDrop={(event) => {
        if (off) return;
        event.preventDefault();
        setDrag(false);
        onFile(event.dataTransfer.files?.[0]);
      }}
    >
      <input
        ref={inputRef}
        id={id}
        name="photo"
        className="sp-photo-zone__input"
        type="file"
        accept={accept}
        disabled={off}
        aria-labelledby={labelId}
        aria-invalid={invalid || undefined}
        aria-describedby={`${stateId} ${hintId}${errorId ? ` ${errorId}` : ''}`}
        onChange={(event) => {
          const picked = event.target.files?.[0];
          // Reset so choosing the same file again (after a cancelled crop) still fires change.
          event.target.value = '';
          onFile(picked);
        }}
      />

      <span className="sp-photo-zone__icon" aria-hidden="true">
        <span className="sp-photo-zone__ghost" />
        <span className="sp-photo-zone__tile">
          <Upload size={18} strokeWidth={1.5} />
        </span>
      </span>

      <span className="sp-photo-zone__text">
        <span className="sp-photo-zone__title" id={stateId}>
          {dropping ? 'วางรูปที่นี่' : preparing ? 'กำลังเปิดรูป…' : 'ลากรูปมาวาง หรือแตะเพื่อเลือกรูป'}
        </span>
        <span className="sp-photo-zone__hint" id={hintId}>
          JPG, PNG หรือ WebP อย่างน้อย 200×200 พิกเซล ระบบจะครอบให้เป็นสี่เหลี่ยมจัตุรัส
        </span>
      </span>
    </label>
  );
}
