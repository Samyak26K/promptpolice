import { useLayoutEffect, useRef, useState } from "react";

/**
 * The checked question as the page heading. Long questions are cut to 2 lines (3 on wide screens)
 * so the score stays on the first screen; "Show full question" expands them. The button only
 * appears when the text is actually cut off, so short questions look exactly as before.
 */
export default function QuestionTitle({ children, style }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => !open && setCut(el.scrollHeight > el.clientHeight + 2);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [children, open]);

  return (
    <div className="q-title">
      <h1 ref={ref} className={`title q-text ${open ? "open" : ""}`} style={style} title={open ? undefined : String(children)}>
        {children}
      </h1>
      {(cut || open) && (
        <button type="button" className="link-btn q-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show full question"}
        </button>
      )}
    </div>
  );
}
