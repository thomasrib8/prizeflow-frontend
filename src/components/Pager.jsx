import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

// Splits a long list (every lead of the account) into pages. The list itself stays whole in memory, so search and
// filters always apply to ALL the leads — only the display is cut. `resetKey` = anything that changes what is listed
// (filters, search, tab): back to page 1 when it changes.
export const PAGE_SIZE = 100;

export function usePaged(items, resetKey, pageSize = PAGE_SIZE) {
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [resetKey]);
  const total = items ? items.length : 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, pageCount);
  const start = (current - 1) * pageSize;
  return {
    pageItems: items ? items.slice(start, start + pageSize) : [],
    page: current, pageCount, total, from: total ? start + 1 : 0, to: Math.min(start + pageSize, total),
    setPage: (p) => { setPage(Math.max(1, Math.min(pageCount, p))); },
  };
}

export default function Pager({ paged }) {
  const { t } = useTranslation('admin');
  if (!paged || paged.pageCount <= 1) return null;
  const go = (p) => { paged.setPage(p); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  return (
    <nav className="pager" aria-label={t('common.pagerLabel')} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', padding: '14px 4px 2px' }}>
      <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>{t('common.pagerRange', { from: paged.from, to: paged.to, total: paged.total })}</span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button type="button" className="btn btn-secondary btn-sm" disabled={paged.page <= 1} onClick={() => go(paged.page - 1)}>← {t('common.pagerPrev')}</button>
        <span style={{ fontSize: 13, fontWeight: 700, minWidth: 64, textAlign: 'center' }}>{t('common.pagerPage', { page: paged.page, count: paged.pageCount })}</span>
        <button type="button" className="btn btn-secondary btn-sm" disabled={paged.page >= paged.pageCount} onClick={() => go(paged.page + 1)}>{t('common.pagerNext')} →</button>
      </span>
    </nav>
  );
}
