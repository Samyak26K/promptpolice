import { useCallback, useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";

export const PAGE_SIZES = [10, 25, 50, 100];

/** Page and rows-per-page kept in the URL (?page=&size=), so Back and links keep the place.
 *  Rows per page is also remembered per list in localStorage. */
export function usePaging(key, defaultSize = 25) {
  const [params, setParams] = useSearchParams();
  const stored = Number(localStorage.getItem(`veril.rows.${key}`));
  const size = PAGE_SIZES.includes(Number(params.get("size"))) ? Number(params.get("size")) : PAGE_SIZES.includes(stored) ? stored : defaultSize;
  const page = Math.max(1, parseInt(params.get("page"), 10) || 1);

  const update = useCallback((changes) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(changes)) (v == null || v === "" || (k === "page" && v === 1)) ? next.delete(k) : next.set(k, String(v));
      return next;
    }, { replace: false });
  }, [setParams]);

  const setPage = useCallback((p) => update({ page: p }), [update]);
  const setSize = useCallback((s) => {
    localStorage.setItem(`veril.rows.${key}`, String(s));
    update({ size: s, page: 1 });
  }, [key, update]);

  return { page, size, offset: (page - 1) * size, setPage, setSize };
}

/** Page numbers with gaps: 1 … 4 5 6 … 20 */
function pages(current, last) {
  const out = [];
  const wanted = new Set([1, last, current - 1, current, current + 1]);
  if (current <= 3) [2, 3, 4].forEach((n) => wanted.add(n));
  if (current >= last - 2) [last - 1, last - 2, last - 3].forEach((n) => wanted.add(n));
  let prev = 0;
  for (let n = 1; n <= last; n++) {
    if (!wanted.has(n)) continue;
    if (n - prev > 1) out.push(`gap-${n}`);
    out.push(n);
    prev = n;
  }
  return out;
}

export default function Pagination({ total, page, size, onPage, onSize, label = "rows" }) {
  if (!total) return null;
  const last = Math.max(1, Math.ceil(total / size));
  const from = (page - 1) * size + 1;
  const to = Math.min(total, page * size);
  const go = (p) => onPage(Math.min(last, Math.max(1, p)));

  return (
    <nav className="pager" aria-label="Pages">
      <label className="pager-size">
        Rows per page
        <select className="select" value={size} onChange={(e) => onSize(Number(e.target.value))}>
          {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <span className="pager-count">{from > total ? `0 of ${total}` : `${from}–${to} of ${total} ${label}`}</span>
      <div className="pager-pages">
        <button type="button" className="pg" onClick={() => go(1)} disabled={page <= 1} aria-label="First page"><ChevronsLeft size={16} /></button>
        <button type="button" className="pg" onClick={() => go(page - 1)} disabled={page <= 1} aria-label="Previous page"><ChevronLeft size={16} /></button>
        {pages(Math.min(page, last), last).map((n) =>
          typeof n === "string" ? <span key={n} className="pg-gap" aria-hidden="true">…</span> : (
            <button key={n} type="button" className={`pg${n === page ? " on" : ""}`} onClick={() => go(n)} aria-current={n === page ? "page" : undefined} aria-label={`Page ${n}`}>{n}</button>
          ))}
        <button type="button" className="pg" onClick={() => go(page + 1)} disabled={page >= last} aria-label="Next page"><ChevronRight size={16} /></button>
        <button type="button" className="pg" onClick={() => go(last)} disabled={page >= last} aria-label="Last page"><ChevronsRight size={16} /></button>
      </div>
    </nav>
  );
}

/** Go back to page 1 when filters change (skips the first render, so a shared ?page= link still works). */
export function useResetPage(setPage, deps) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/** If the page is past the end (e.g. after deleting rows), jump to the last page. */
export function useClampPage(data, paging) {
  useEffect(() => {
    if (!data || !data.total || data.items.length) return;
    const last = Math.max(1, Math.ceil(data.total / paging.size));
    if (paging.page > last) paging.setPage(last);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
}
