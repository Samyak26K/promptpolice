import { useEffect, useRef, useState } from "react";

/** In-app replacement for window.confirm / window.prompt.
 *    if (!(await confirm({ title, message, confirmLabel, danger }))) return;
 *    const reason = await ask({ title, message, placeholder });          // string, or null if cancelled
 *    await ask({ title, message, mustType: "DELETE", danger })           // confirm only after typing the word
 *  <Dialogs /> is mounted once in App. */
let push = null;
const queue = [];

function open(opts) {
  return new Promise((resolve) => {
    const item = { ...opts, resolve };
    if (push) push(item);
    else queue.push(item);
  });
}

export const confirm = (opts) => open({ kind: "confirm", ...opts });
export const ask = (opts) => open({ kind: "prompt", ...opts });

export function Dialogs() {
  const [d, setD] = useState(null);
  const [text, setText] = useState("");
  const panel = useRef(null);
  const input = useRef(null);
  const lastFocus = useRef(null);

  useEffect(() => {
    push = (item) => {
      lastFocus.current = document.activeElement;
      setText(item.defaultValue || "");
      setD(item);
    };
    if (queue.length) push(queue.shift());
    return () => { push = null; };
  }, []);

  useEffect(() => {
    if (!d) return;
    const t = setTimeout(() => (input.current || panel.current?.querySelector("[data-primary]"))?.focus(), 30);
    return () => clearTimeout(t);
  }, [d]);

  if (!d) return null;
  const prompt = d.kind === "prompt";
  const blocked = d.mustType ? text.trim() !== d.mustType : false;

  function close(value) {
    d.resolve(value);
    setD(null);
    lastFocus.current?.focus?.();
    if (queue.length) setTimeout(() => push?.(queue.shift()), 0);
  }
  const ok = () => !blocked && close(prompt ? (d.mustType ? true : text) : true);
  const cancel = () => close(prompt && !d.mustType ? null : false);

  function onKey(e) {
    if (e.key === "Escape") { e.preventDefault(); cancel(); }
    if (e.key === "Tab") {
      const f = [...panel.current.querySelectorAll("button, input")].filter((el) => !el.disabled);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }

  return (
    <div className="dialog-scrim" onMouseDown={(e) => e.target === e.currentTarget && cancel()}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dlg-title" aria-describedby="dlg-msg" ref={panel} onKeyDown={onKey}>
        <h2 id="dlg-title">{d.title}</h2>
        {d.message && <p id="dlg-msg">{d.message}</p>}
        {prompt && (
          <form onSubmit={(e) => { e.preventDefault(); ok(); }}>
            {d.mustType && <label className="dlg-hint" htmlFor="dlg-input">Type <b>{d.mustType}</b> to confirm</label>}
            <input id="dlg-input" ref={input} className="input" value={text} onChange={(e) => setText(e.target.value)}
              placeholder={d.placeholder || ""} maxLength={d.maxLength || 300} autoComplete="off" />
          </form>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={cancel}>{d.cancelLabel || "Cancel"}</button>
          <button type="button" data-primary className={`btn ${d.danger ? "danger-solid" : "primary"}`} onClick={ok} disabled={blocked}>
            {d.confirmLabel || "OK"}
          </button>
        </div>
      </div>
    </div>
  );
}
