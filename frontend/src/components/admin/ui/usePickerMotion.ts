import { useEffect, type RefObject } from 'react';
import gsap from 'gsap';

/**
 * GSAP choreography for a customizable `<select>` (appearance: base-select).
 *
 * The browser owns opening and closing, and there is no open/close event for a select, so this
 * watches `:open` for a few frames after any pointer or key press that could open it.
 * In: the options drop in one after another with a little spring, and the chevron turns over.
 * Out: the chevron turns back; the list itself fades out in CSS (the browser removes it at once,
 * so only CSS `allow-discrete` can keep it on screen while it leaves).
 * Skipped entirely without base-select support or under `prefers-reduced-motion: reduce`.
 */
export function usePickerMotion(
  selectRef: RefObject<HTMLSelectElement | null>,
  chevronRef: RefObject<SVGSVGElement | null>,
): void {
  useEffect(() => {
    const select = selectRef.current;
    if (!select || typeof CSS === 'undefined' || !CSS.supports('appearance', 'base-select')) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const isOpen = () => {
      try {
        return select.matches(':open');
      } catch {
        return false;
      }
    };

    let open = false;
    let raf = 0;
    let tl: gsap.core.Timeline | null = null;

    const playIn = () => {
      tl?.kill();
      const options = Array.from(select.querySelectorAll('option'));
      tl = gsap.timeline();
      tl.fromTo(
        options,
        // Tweens custom properties that the stylesheet turns into a transform, so GSAP never
        // rewrites the options' own `translate`/`scale` (the hover and press effects).
        { opacity: 0, '--in-y': '-10px', '--in-s': 0.94 },
        { opacity: 1, '--in-y': '0px', '--in-s': 1, duration: 0.42, ease: 'back.out(1.7)', stagger: 0.04, clearProps: 'opacity,--in-y,--in-s' },
        0,
      );
      if (chevronRef.current) tl.to(chevronRef.current, { rotation: 180, duration: 0.36, ease: 'back.out(2)' }, 0);
    };

    const playOut = () => {
      // Closing mid-entrance: drop the half-played option styles so nothing stays faded.
      tl?.kill();
      tl = null;
      gsap.set(select.querySelectorAll('option'), { clearProps: 'opacity,--in-y,--in-s' });
      if (chevronRef.current)
        gsap.to(chevronRef.current, { rotation: 0, duration: 0.24, ease: 'power2.out', clearProps: 'transform' });
    };

    // While open, keep checking so the out beat plays however it closes (pick, Esc, click away).
    const watch = (framesToOpen: number) => {
      cancelAnimationFrame(raf);
      const tick = () => {
        const now = isOpen();
        if (now && !open) {
          open = true;
          playIn();
        } else if (!now && open) {
          open = false;
          playOut();
          return;
        }
        if (open || framesToOpen-- > 0) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };

    const onIntent = () => {
      if (reduce.matches) return;
      watch(12);
    };
    select.addEventListener('pointerdown', onIntent);
    select.addEventListener('keydown', onIntent);
    return () => {
      select.removeEventListener('pointerdown', onIntent);
      select.removeEventListener('keydown', onIntent);
      cancelAnimationFrame(raf);
      tl?.kill();
      if (chevronRef.current) gsap.set(chevronRef.current, { clearProps: 'transform' });
    };
  }, [selectRef, chevronRef]);
}
