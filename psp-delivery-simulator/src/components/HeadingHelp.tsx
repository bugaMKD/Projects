import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Non-modal heading help. The portal prevents panels and scroll containers clipping the popup. */
export function HeadingHelp({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  const trigger = useRef<HTMLSpanElement>(null);
  const popup = useRef<HTMLSpanElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const open = (hovered || focused) && !dismissed;

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const anchor = trigger.current;
      const tip = popup.current;
      if (!anchor || !tip) return;
      const rect = anchor.getBoundingClientRect();
      const { innerWidth: width, innerHeight: height } = window;
      const left = Math.max(12, Math.min(rect.left, width - tip.offsetWidth - 12));
      const below = rect.bottom;
      const top = below + tip.offsetHeight <= height - 12
        ? below : Math.max(12, rect.top - tip.offsetHeight);
      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, children]);

  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setDismissed(true); };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [open]);

  return <span className="psp-heading-help"
    onMouseEnter={() => { setHovered(true); setDismissed(false); }}
    onMouseLeave={() => setHovered(false)}>
    <span ref={trigger} className="psp-heading-help-trigger" tabIndex={0} aria-describedby={id}
      onFocus={() => { setFocused(true); setDismissed(false); }}
      onBlur={() => setFocused(false)}>{title}</span>
    {createPortal(<span ref={popup} id={id} role="tooltip" className="psp-heading-help-popup" hidden={!open}>{children}</span>, document.body)}
  </span>;
}
