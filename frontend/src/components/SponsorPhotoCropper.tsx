/**
 * Square crop dialog for the optional sponsor profile picture (PLAN §8 P2). Native modal <dialog>
 * (top layer, inert page, focus trap, Esc = cancel) like HumanCheckDialog/SlipLightbox; the page
 * behind is never touched, and the picked file lives in the parent's state only.
 *
 * Geometry comes from lib/sponsor-photo-crop (pure, unit-tested): the image always covers the
 * square, the pan cannot expose an edge, and the exported canvas is `outputSide()` a side — so the
 * upload is exactly square and within the server's 200-2048 px rule, whichever device cropped it.
 * Everything is pointer events + a range input, so it works in the Facebook/LINE in-app WebViews
 * and with a keyboard alone. No new dependency.
 */
import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { Image as ImageIcon, TriangleAlert, ZoomIn } from 'lucide-react';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  clampPan,
  clampZoom,
  cropRect,
  displaySize,
  outputSide,
  type CropGeometry,
} from '../lib/sponsor-photo-crop';
import { cropToSquare } from '../lib/sponsor-upload';

export interface SponsorPhotoSource {
  file: File;
  /** Object URL of the picked file; owned by the parent. */
  url: string;
  width: number;
  height: number;
}

interface Props {
  /** Mounted only while a photo is being cropped, so opening and closing is the parent's call. */
  source: SponsorPhotoSource;
  onCancel: () => void;
  onConfirm: (file: File) => void;
}

const ARROW_STEP = 10;
const ARROW_STEP_FAST = 40;
/** Viewport is min(320px, 100%); 360 px screens get a small margin inside the dialog. */
const MAX_VIEWPORT = 320;

const EXPORT_FAILED = 'สร้างไฟล์รูปไม่สำเร็จ กรุณาลองครอบรูปใหม่อีกครั้ง หรือเลือกรูปอื่น';

export function SponsorPhotoCropper({ source, onCancel, onConfirm }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const titleId = useId();
  const textId = useId();
  const zoomId = useId();

  const [viewport, setViewport] = useState(MAX_VIEWPORT);
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  /** Rule-of-thirds grid: full while dragging/zooming, dimmed at rest (PLAN §8 P3). */
  const [gridActive, setGridActive] = useState(false);
  const gridTimer = useRef(0);

  /** Live pointers and the batch's starting gesture, for drag and two-finger pinch. */
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ offsetX: number; offsetY: number; distance: number; zoom: number; midX: number; midY: number } | null>(
    null,
  );
  /** Set once the crop is applied, so the dialog's close event cannot also cancel the pick. */
  const settled = useRef(false);

  const cancel = useCallback(() => {
    if (settled.current || busy) return;
    settled.current = true;
    onCancel();
  }, [busy, onCancel]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (!dlg.open) dlg.showModal();
    titleRef.current?.focus();
  }, []);

  // Keep the square in step with the dialog's width (fluid at 360 px, 320 px from 640 up).
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver !== 'function') return;
    const ro = new ResizeObserver(() => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 0) setViewport(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const geometry: CropGeometry = {
    imageWidth: source.width,
    imageHeight: source.height,
    viewport,
    zoom: clampZoom(zoom),
    offsetX: offset.x,
    offsetY: offset.y,
  };
  const pan = clampPan(geometry);
  const shown = displaySize(geometry);

  const applyZoom = useCallback((next: number) => {
    const z = clampZoom(next);
    setZoom(z);
    // Re-clamp the pan for the new zoom in the same commit, so zooming out then in cannot jump.
    setOffset((prev) =>
      clampPan({ imageWidth: source.width, imageHeight: source.height, viewport, zoom: z, offsetX: prev.x, offsetY: prev.y }),
    );
  }, [source.width, source.height, viewport]);

  const nudge = useCallback((dx: number, dy: number) => {
    setOffset((prev) => {
      const moved = clampPan({
        imageWidth: source.width,
        imageHeight: source.height,
        viewport,
        zoom,
        offsetX: prev.x + dx,
        offsetY: prev.y + dy,
      });
      return { x: moved.x, y: moved.y };
    });
  }, [source.width, source.height, viewport, zoom]);

  const wakeGrid = useCallback(() => {
    window.clearTimeout(gridTimer.current);
    setGridActive(true);
  }, []);

  const restGrid = useCallback((delay = 0) => {
    window.clearTimeout(gridTimer.current);
    gridTimer.current = window.setTimeout(() => setGridActive(false), delay);
  }, []);

  useEffect(() => () => window.clearTimeout(gridTimer.current), []);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (busy) return;
    wakeGrid();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const list = [...pointers.current.values()];
    if (list.length === 1) {
      gesture.current = { offsetX: pan.x, offsetY: pan.y, distance: 0, zoom, midX: list[0].x, midY: list[0].y };
    } else if (list.length === 2) {
      gesture.current = {
        offsetX: pan.x,
        offsetY: pan.y,
        distance: Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y),
        zoom,
        midX: (list[0].x + list[1].x) / 2,
        midY: (list[0].y + list[1].y) / 2,
      };
    }
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (busy || !pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const start = gesture.current;
    const list = [...pointers.current.values()];
    if (!start) return;

    if (list.length >= 2) {
      const distance = Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y);
      const midX = (list[0].x + list[1].x) / 2;
      const midY = (list[0].y + list[1].y) / 2;
      const nextZoom = clampZoom(start.distance > 0 ? start.zoom * (distance / start.distance) : start.zoom);
      setZoom(nextZoom);
      const moved = clampPan({
        imageWidth: source.width,
        imageHeight: source.height,
        viewport,
        zoom: nextZoom,
        offsetX: start.offsetX + (midX - start.midX),
        offsetY: start.offsetY + (midY - start.midY),
      });
      setOffset({ x: moved.x, y: moved.y });
      return;
    }

    const moved = clampPan({
      imageWidth: source.width,
      imageHeight: source.height,
      viewport,
      zoom,
      offsetX: start.offsetX + (event.clientX - start.midX),
      offsetY: start.offsetY + (event.clientY - start.midY),
    });
    setOffset({ x: moved.x, y: moved.y });
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId);
    const list = [...pointers.current.values()];
    if (list.length === 0) {
      gesture.current = null;
      restGrid(300);
    } else if (list.length === 1) {
      gesture.current = { offsetX: pan.x, offsetY: pan.y, distance: 0, zoom, midX: list[0].x, midY: list[0].y };
    }
  }

  function onStageKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (busy) return;
    const step = event.shiftKey ? ARROW_STEP_FAST : ARROW_STEP;
    if (event.key === 'ArrowLeft') nudge(-step, 0);
    else if (event.key === 'ArrowRight') nudge(step, 0);
    else if (event.key === 'ArrowUp') nudge(0, -step);
    else if (event.key === 'ArrowDown') nudge(0, step);
    else return;
    wakeGrid();
    restGrid(700);
    event.preventDefault();
  }

  function onZoomInput(event: ChangeEvent<HTMLInputElement>) {
    applyZoom(Number(event.target.value) / 100);
    wakeGrid();
    restGrid(700);
  }

  async function confirm() {
    if (busy) return;
    const img = imgRef.current;
    if (!img || img.naturalWidth === 0) {
      setFailed(EXPORT_FAILED);
      return;
    }
    setBusy(true);
    setFailed(null);
    try {
      const file = await cropToSquare({
        source: img,
        rect: cropRect({ ...geometry, offsetX: pan.x, offsetY: pan.y }),
        side: outputSide({ ...geometry, offsetX: pan.x, offsetY: pan.y }),
      });
      if (!file) {
        setFailed(EXPORT_FAILED);
        return;
      }
      settled.current = true;
      onConfirm(file);
    } catch {
      setFailed(EXPORT_FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="sp-crop"
      aria-labelledby={titleId}
      aria-describedby={textId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) {
          dialogRef.current?.close();
          cancel();
        }
      }}
      onClose={cancel}
    >
      <h2 id={titleId} ref={titleRef} className="sp-crop__title" tabIndex={-1}>
        ครอบรูปโปรไฟล์ให้เป็นสี่เหลี่ยมจัตุรัส
      </h2>
      <p id={textId} className="sp-crop__text">
        ลากรูปเพื่อจัดตำแหน่ง ใช้แถบซูมหรือบีบนิ้วเพื่อขยาย ระบบจะส่งรูปเป็นสี่เหลี่ยมจัตุรัสเสมอ
      </p>

      <div
        ref={stageRef}
        className="sp-crop__stage"
        role="group"
        aria-label="พื้นที่ครอบรูป ลากหรือใช้ปุ่มลูกศรเพื่อเลื่อนรูป"
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onStageKeyDown}
        data-busy={busy || undefined}
      >
        <img
          ref={imgRef}
          className="sp-crop__img"
          src={source.url}
          alt=""
          draggable={false}
          style={{
            width: `${shown.width}px`,
            height: `${shown.height}px`,
            left: `${(viewport - shown.width) / 2 + pan.x}px`,
            top: `${(viewport - shown.height) / 2 + pan.y}px`,
          }}
        />
        <span className="sp-crop__frame" data-active={gridActive || undefined} aria-hidden="true" />
      </div>

      <div className="sp-crop__zoom">
        <label className="sp-crop__zoom-label" htmlFor={zoomId}>
          <ZoomIn aria-hidden="true" size={16} strokeWidth={1.5} />
          ซูม
        </label>
        <input
          id={zoomId}
          className="sp-crop__range"
          type="range"
          min={MIN_ZOOM * 100}
          max={MAX_ZOOM * 100}
          step={1}
          value={Math.round(clampZoom(zoom) * 100)}
          onChange={onZoomInput}
          disabled={busy}
          aria-valuetext={`${Math.round(clampZoom(zoom) * 100)}%`}
        />
        <span className="sp-crop__zoom-value font-mono tabular-nums" aria-hidden="true">
          {Math.round(clampZoom(zoom) * 100)}%
        </span>
      </div>

      {failed && (
        <p className="sp-error sp-crop__error" role="alert">
          <TriangleAlert size={16} strokeWidth={1.5} aria-hidden="true" />
          <span>{failed}</span>
        </p>
      )}

      <div className="sp-crop__actions">
        <button type="button" className="sp-btn sp-btn--secondary" onClick={cancel} disabled={busy}>
          ยกเลิก
        </button>
        <button type="button" className="sp-btn sp-btn--primary" onClick={() => void confirm()} disabled={busy} aria-busy={busy || undefined}>
          <ImageIcon className="sp-ico" size={16} strokeWidth={1.5} aria-hidden="true" />
          <span>{busy ? 'กำลังเตรียมรูป…' : 'ใช้รูปนี้'}</span>
        </button>
      </div>
    </dialog>
  );
}
