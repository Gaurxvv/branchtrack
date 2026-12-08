'use client';

import { ExternalLink, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatDateUtc } from '@/lib/format-date';

const PAGE_SIZE_OPTIONS = [10, 25, 50] as const;

export interface ApplicationRow {
  id: string;
  companyName: string;
  roleTitle: string;
  appliedAt: string; // ISO string
  source: string; // 'linkedin' | 'wellfound' | 'email_outreach' | 'company_site' | 'referral' | 'other'
  jobUrl: string | null;
  gmailThreadId: string | null;
}

const SOURCE_LABELS: Record<string, string> = {
  linkedin: 'LinkedIn',
  wellfound: 'Wellfound',
  email_outreach: 'Email',
  company_site: 'Company site',
  referral: 'Referral',
  other: 'Other',
  gmail: 'Email',
  manual: 'Manual',
};

function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}

function redirectFor(row: ApplicationRow): { label: string; url: string } | null {
  if (row.jobUrl) {
    return { label: 'Open', url: row.jobUrl };
  }
  if (row.gmailThreadId) {
    return {
      label: 'Open email',
      url: `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(row.gmailThreadId)}`,
    };
  }
  return null;
}

export function ApplicationsList({
  applications,
  onSelect,
}: {
  applications: ApplicationRow[];
  onSelect?: (id: string) => void;
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'date' | 'alpha'>('date');
  const [sortDesc, setSortDesc] = useState(true);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZE_OPTIONS[0]);
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return applications;
    return applications.filter(
      (app) =>
        app.companyName.toLowerCase().includes(q) ||
        app.roleTitle.toLowerCase().includes(q) ||
        sourceLabel(app.source).toLowerCase().includes(q)
    );
  }, [applications, searchQuery]);

  const sorted = useMemo(() => {
    return [...filtered].sort((a, b) => {
      let order: number;
      if (sortBy === 'date') {
        order = new Date(a.appliedAt).getTime() - new Date(b.appliedAt).getTime();
      } else {
        order =
          a.companyName.localeCompare(b.companyName) ||
          a.roleTitle.localeCompare(b.roleTitle);
      }
      return sortDesc ? -order : order;
    });
  }, [filtered, sortBy, sortDesc]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, sorted.length);
  const pageRows = useMemo(
    () => sorted.slice(startIndex, endIndex),
    [sorted, startIndex, endIndex]
  );

  useEffect(() => {
    setPage(1);
  }, [applications.length, pageSize, sortBy, sortDesc, searchQuery]);

  const handleSort = (col: 'date' | 'alpha') => {
    if (sortBy === col) {
      setSortDesc((prev) => !prev);
    } else {
      setSortBy(col);
      setSortDesc(col === 'date');
    }
  };

  const headerButton = (col: 'date' | 'alpha', label: string) => {
    const active = sortBy === col;
    const indicator = active ? (sortDesc ? '↓' : '↑') : '';
    return (
      <button
        type="button"
        onClick={() => handleSort(col)}
        className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-zinc-400 hover:text-zinc-200"
      >
        {label}
        <span aria-hidden="true">{indicator}</span>
      </button>
    );
  };

  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-950 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-zinc-100">
          Applications ({filtered.length}
          {searchQuery.trim() ? ` of ${applications.length}` : ''})
        </h2>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search company, role, source..."
            aria-label="Search applications"
            className="w-full rounded-lg border border-zinc-800 bg-zinc-900 py-1.5 pl-8 pr-7 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500/60 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {applications.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-800 px-4 py-10 text-center">
          <p className="text-sm font-medium text-zinc-200">No applications yet</p>
          <p className="mt-1 text-xs text-zinc-500">
            Run Gmail sync or paste a job link to see applications here.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-800 px-4 py-10 text-center">
          <p className="text-sm font-medium text-zinc-200">No matching applications</p>
          <p className="mt-1 text-xs text-zinc-500">
            No applications match &ldquo;{searchQuery.trim()}&rdquo;.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] table-fixed text-left text-sm">
            <colgroup>
              <col style={{ width: '18%' }} />
              <col style={{ width: '34%' }} />
              <col style={{ width: '16%' }} />
              <col style={{ width: '14%' }} />
              <col style={{ width: '18%' }} />
            </colgroup>
            <thead>
              <tr className="border-b border-zinc-800">
                <th className="py-2 pr-3">{headerButton('alpha', 'Company')}</th>
                <th className="py-2 pr-3 text-xs font-semibold uppercase tracking-wide text-zinc-400">
                  Role
                </th>
                <th className="py-2 pr-3">{headerButton('date', 'Applied')}</th>
                <th className="py-2 pr-3 text-xs font-semibold uppercase tracking-wide text-zinc-400">
                  Source
                </th>
                <th className="py-2 text-right text-xs font-semibold uppercase tracking-wide text-zinc-400">
                  Redirect
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {pageRows.map((row) => {
                const redirect = redirectFor(row);
                return (
                  <tr key={row.id} className="hover:bg-zinc-900/70">
                    <td className="py-2.5 pr-3 font-medium text-zinc-100">
                      <div className="truncate" title={row.companyName}>
                        {onSelect ? (
                          <button
                            type="button"
                            onClick={() => onSelect(row.id)}
                            className="block max-w-full truncate text-left hover:text-emerald-400 hover:underline"
                          >
                            {row.companyName}
                          </button>
                        ) : (
                          row.companyName
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-zinc-200">
                      <div className="truncate" title={row.roleTitle}>
                        {row.roleTitle}
                      </div>
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 tabular-nums text-zinc-400">
                      {formatDateUtc(row.appliedAt)}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-3 text-zinc-400">
                      {sourceLabel(row.source)}
                    </td>
                    <td className="whitespace-nowrap py-2.5 text-right">
                      {redirect ? (
                        <a
                          href={redirect.url}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`${redirect.label} for ${row.companyName}`}
                          className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs font-medium text-emerald-400 hover:bg-zinc-800"
                        >
                          {redirect.label}
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      ) : (
                        <span className="text-xs text-zinc-600">No link</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {applications.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 pt-3">
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <label htmlFor="apps-page-size">Rows per page</label>
            <select
              id="apps-page-size"
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-200"
            >
              {PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
            <span className="tabular-nums text-zinc-500">
              {startIndex + 1}–{endIndex} of {sorted.length}
            </span>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setPage(1)}
              disabled={currentPage === 1}
              aria-label="First page"
              className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              «
            </button>
            <button
              type="button"
              onClick={() => setPage((prev) => Math.max(1, prev - 1))}
              disabled={currentPage === 1}
              aria-label="Previous page"
              className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              ‹
            </button>
            <span className="px-2 text-xs tabular-nums text-zinc-300">
              {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
              disabled={currentPage === totalPages}
              aria-label="Next page"
              className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              ›
            </button>
            <button
              type="button"
              onClick={() => setPage(totalPages)}
              disabled={currentPage === totalPages}
              aria-label="Last page"
              className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              »
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
