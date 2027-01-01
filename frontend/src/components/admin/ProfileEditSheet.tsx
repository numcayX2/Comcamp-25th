import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { motion, useIsPresent } from 'motion/react';
import { EASE_OUT, EXPAND, FADE_EXIT, SIZE_SPRING } from './ui/motion';

/**
 * Desktop side sheet for an applicant profile: a native modal <dialog> (top layer,
 * focus trap, inert page) holding a card that slides in from the right over a dimmed page.
 * The sheet opens in view mode and can switch to edit mode. The parent owns the open
 * state and unmounts this component to close it; the X button, the backdrop and Esc
 * only *request* a close, so the editor's dirty guard gets the final word.
 */
export function ProfileEditSheet(props: {
  labelledBy: string;
  /** Runs once the dialog has left the page and it is interactive again: move focus from here. */
  onClosed: () => void;
  onRequestClose: () => void;
  header: ReactNode;
  actions?: ReactNode;
  bodyKey?: string;
  children: ReactNode;
}) {
  const { labelledBy, onClosed, onRequestClose, header, actions, bodyKey, children } = props;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const isPresent = useIsPresent();

  useLayoutEffect(() => {
    const dlg = dialogRef.current;
    if (dlg && !dlg.open) dlg.showModal();
  }, []);

  // Esc fires the dialog `cancel` event: keep the dialog open and let the editor decide.
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    const onCancel = (e: Event) => {
      e.preventDefault();
      onRequestClose();
    };
    dlg.addEventListener('cancel', onCancel);
    return () => dlg.removeEventListener('cancel', onCancel);
  }, [onRequestClose]);

  // Lock page scroll while the sheet is up; the card scrolls internally instead.
  useEffect(() => {
    const root = document.documentElement;
    const prevOverflow = root.style.overflow;
    const prevGutter = root.style.scrollbarGutter;
    root.style.overflow = 'hidden';
    root.style.scrollbarGutter = 'stable';
    return () => {
      root.style.overflow = prevOverflow;
      root.style.scrollbarGutter = prevGutter;
    };
  }, []);

  // Runs after the dialog has left the DOM (focus cannot move behind an open modal).
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  useEffect(() => {
    return () => {
      requestAnimationFrame(() => onClosedRef.current());
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={labelledBy}
      className="m-0 h-dvh max-h-none w-screen max-w-none overflow-clip bg-transparent p-0 backdrop:bg-transparent"
      style={{ color: 'var(--color-ink)' }}
    >
      <motion.div
        aria-hidden="true"
        className="fixed inset-0 backdrop-blur-[2px]"
        style={{ backgroundColor: 'color-mix(in srgb, var(--color-ink) 32%, transparent)' }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: FADE_EXIT }}
        transition={EXPAND}
        onClick={onRequestClose}
      />
      <motion.div
        className="fixed inset-y-3 right-3 flex w-[min(44rem,calc(100vw-24px))] flex-col overflow-clip rounded-[28px]"
        style={{ backgroundColor: 'var(--bg-card)', boxShadow: 'var(--shadow-float)' }}
        initial={{ x: 56, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        exit={{ x: 40, opacity: 0, transition: { duration: 0.18, ease: EASE_OUT } }}
        transition={SIZE_SPRING}
        inert={!isPresent || undefined}
      >
        <div className="relative shrink-0 border-b px-6 pt-6 pb-5" style={{ borderColor: 'var(--color-border)' }}>
          {header}
          <div className="absolute right-4 top-4 flex items-center gap-2">
            {actions}
            <button
              type="button"
              onClick={onRequestClose}
              aria-label="ปิด"
              className="flex size-11 items-center justify-center rounded-full transition-colors hover:bg-[var(--bg-surface)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-tech)]"
            >
              <X aria-hidden="true" size={18} strokeWidth={1.5} />
            </button>
          </div>
        </div>
        <div key={bodyKey} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
      </motion.div>
    </dialog>
  );
}
