import { useEffect, useState } from 'react';

export interface PaginationState {
  page: number;
  pageSize: number;
  pageCount: number;
  total: number;
  /** Zero-based slice bounds for the current page. */
  start: number;
  end: number;
  setPage: (page: number) => void;
  setPageSize: (size: number) => void;
}

/** Keep a list paged; resets to page 1 whenever resetKey changes and clamps when data shrinks. */
export function usePagination(total: number, resetKey: string | number = '', initialPageSize = 10): PaginationState {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState(initialPageSize);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  useEffect(() => {
    setPage(1);
  }, [resetKey]);
  useEffect(() => {
    setPage((p) => Math.min(Math.max(1, p), pageCount));
  }, [pageCount]);
  const safePage = Math.min(Math.max(1, page), pageCount);
  return {
    page: safePage,
    pageSize,
    pageCount,
    total,
    start: (safePage - 1) * pageSize,
    end: safePage * pageSize,
    setPage: (p) => setPage(Math.min(Math.max(1, p), pageCount)),
    setPageSize: (n) => {
      if (!Number.isFinite(n) || n < 1) return;
      setPageSizeState(n);
      setPage(1);
    },
  };
}

interface PaginationProps {
  state: PaginationState;
  /** Unit label shown in "共 N <unit>". */
  unit?: string;
  sizes?: number[];
  className?: string;
}

export function Pagination({ state, unit = '条', sizes = [10, 20, 50], className = '' }: PaginationProps) {
  const { page, pageCount, total, pageSize, setPage, setPageSize } = state;
  const pages: number[] = [];
  for (let n = 1; n <= pageCount; n++) {
    if (n === 1 || n === pageCount || Math.abs(n - page) <= 1) pages.push(n);
  }
  return (
    <div className={`pager ${className}`}>
      <span className="pager-info muted">
        共 {total} {unit} · 第 {page}/{pageCount} 页
      </span>
      <span className="pager-controls">
        <button type="button" className="btn btn-sm pager-btn" onClick={() => setPage(page - 1)} disabled={page <= 1} aria-label="上一页" title="上一页">
          ‹
        </button>
        {pages.map((n, idx) => (
          <span key={n} className="pager-page-wrap">
            {idx > 0 && n - pages[idx - 1] > 1 ? <span className="pager-ellipsis muted">…</span> : null}
            <button
              type="button"
              className={`btn btn-sm pager-btn ${n === page ? 'pager-active' : ''}`}
              onClick={() => setPage(n)}
              aria-current={n === page ? 'page' : undefined}
            >
              {n}
            </button>
          </span>
        ))}
        <button
          type="button"
          className="btn btn-sm pager-btn"
          onClick={() => setPage(page + 1)}
          disabled={page >= pageCount}
          aria-label="下一页"
          title="下一页"
        >
          ›
        </button>
        <select
          className="text-input pager-size"
          value={pageSize}
          onChange={(e) => setPageSize(Number(e.target.value))}
          aria-label="每页条数"
          title="每页条数"
        >
          {sizes.map((n) => (
            <option key={n} value={n}>
              {n} 条/页
            </option>
          ))}
        </select>
      </span>
    </div>
  );
}
