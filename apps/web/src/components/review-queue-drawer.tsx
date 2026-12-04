'use client';

import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatApiError } from '@/lib/format-error';

export interface ReviewItem {
  id: string;
  companyName: string;
  roleTitle: string;
  source: string;
  appliedMonth: string;
  confidence: number;
}

export interface MergeTargetOption {
  id: string;
  companyName: string;
  roleTitle: string;
  appliedMonth: string;
  needsReview?: boolean;
}

/** Filters existing non-review applications eligible as merge targets. */
export function buildMergeCandidates(
  applications: MergeTargetOption[],
  excludeId?: string
): MergeTargetOption[] {
  return applications.filter((app) => !app.needsReview && app.id !== excludeId);
}

export function ReviewQueueDrawerContent({
  items,
  mergeCandidates,
  mergeTargets,
  error,
  loading,
  busyId,
  onMergeTargetChange,
  onAction,
  onClose,
}: {
  items: ReviewItem[];
  mergeCandidates: MergeTargetOption[];
  mergeTargets: Record<string, string>;
  error: string | null;
  loading: boolean;
  busyId: string | null;
  onMergeTargetChange: (applicationId: string, mergeIntoId: string) => void;
  onAction: (applicationId: string, action: 'confirm' | 'dismiss' | 'merge') => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60">
      <div className="h-full w-full max-w-md overflow-y-auto border-l border-zinc-800 bg-zinc-950 p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-100">Needs Review ({items.length})</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="text-zinc-400 hover:text-zinc-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        <div className="mt-4 space-y-3">
          {loading && items.length === 0 && (
            <p className="text-sm text-zinc-400">Loading review queue...</p>
          )}
          {!loading && items.length === 0 && (
            <p className="text-sm text-zinc-500">All caught up—no low-confidence captures.</p>
          )}
          {items.map((item) => {
            const candidates = buildMergeCandidates(mergeCandidates, item.id);
            const selectedTarget = mergeTargets[item.id] ?? '';
            const isBusy = busyId === item.id;
            return (
              <div key={item.id} className="rounded-lg border border-zinc-800 bg-zinc-900 p-3">
                <div className="text-sm font-medium text-zinc-100">
                  {item.companyName} — {item.roleTitle}
                </div>
                <div className="mt-1 text-xs text-zinc-400">
                  {item.source} · {item.appliedMonth} · confidence {Math.round(item.confidence * 100)}%
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onAction(item.id, 'confirm')}
                    className="rounded bg-emerald-500 px-2.5 py-1 text-xs font-medium text-zinc-950 disabled:opacity-50"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onAction(item.id, 'dismiss')}
                    className="rounded bg-zinc-800 px-2.5 py-1 text-xs text-zinc-300 disabled:opacity-50"
                  >
                    Dismiss
                  </button>
                </div>

                {candidates.length > 0 && (
                  <div className="mt-3 flex items-center gap-2">
                    <select
                      aria-label={`Merge target for ${item.companyName} ${item.roleTitle}`}
                      value={selectedTarget}
                      disabled={isBusy}
                      onChange={(e) => onMergeTargetChange(item.id, e.target.value)}
                      className="min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-200"
                    >
                      <option value="">Merge into existing...</option>
                      {candidates.map((target) => (
                        <option key={target.id} value={target.id}>
                          {target.companyName} — {target.roleTitle} ({target.appliedMonth})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={isBusy || !selectedTarget}
                      onClick={() => onAction(item.id, 'merge')}
                      className="rounded bg-sky-500 px-2.5 py-1 text-xs font-medium text-zinc-950 disabled:opacity-50"
                    >
                      Merge
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function ReviewQueueDrawer({
  open,
  onClose,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [mergeCandidates, setMergeCandidates] = useState<MergeTargetOption[]>([]);
  const [mergeTargets, setMergeTargets] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const [reviewRes, appsRes] = await Promise.all([
        fetch('/api/review'),
        fetch('/api/applications'),
      ]);
      if (!reviewRes.ok) {
        const body = await reviewRes.json().catch(() => null);
        setError(formatApiError(body?.error, 'Failed to load review queue'));
        return;
      }
      const reviewData = await reviewRes.json();
      setItems(reviewData.items ?? []);

      if (appsRes.ok) {
        const appsData = await appsRes.json();
        setMergeCandidates(buildMergeCandidates(appsData.applications ?? []));
      } else {
        const appsErr = await appsRes.json().catch(() => null);
        setError(formatApiError(appsErr?.error, 'Failed to load merge targets'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load review queue');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) {
      void load();
    }
  }, [open]);

  if (!open) return null;

  async function act(applicationId: string, action: 'confirm' | 'dismiss' | 'merge') {
    const mergeIntoId = action === 'merge' ? mergeTargets[applicationId] : undefined;
    if (action === 'merge' && !mergeIntoId) {
      setError('Select an existing application to merge into.');
      return;
    }

    setBusyId(applicationId);
    setError(null);
    try {
      const res = await fetch('/api/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          applicationId,
          action,
          ...(mergeIntoId ? { mergeIntoId } : {}),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(formatApiError(body?.error, `Review action "${action}" failed`));
        return;
      }
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Review action failed');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <ReviewQueueDrawerContent
      items={items}
      mergeCandidates={mergeCandidates}
      mergeTargets={mergeTargets}
      error={error}
      loading={loading}
      busyId={busyId}
      onMergeTargetChange={(applicationId, mergeIntoId) =>
        setMergeTargets((prev) => ({ ...prev, [applicationId]: mergeIntoId }))
      }
      onAction={(applicationId, action) => void act(applicationId, action)}
      onClose={onClose}
    />
  );
}
