'use client';

import {
  ApplicationStatusSchema,
  type ApplicationStatus,
  type RoleCategory,
} from '@job-tracker/core';
import { ExternalLink, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatApiError } from '@/lib/format-error';
import { formatDateTimeUtc } from '@/lib/format-date';

export interface ApplicationDetail {
  id: string;
  companyName: string;
  roleTitle: string;
  roleCategory: RoleCategory;
  source: string;
  appliedMonth: string;
  currentStatus: ApplicationStatus;
  jobUrl: string | null;
  jdRaw?: string | null;
  jdSummary: { summary: string; skills: string[]; location: string | null } | null;
}

export interface TimelineEvent {
  id: string;
  eventType: string;
  occurredAt: string;
  channel: string;
  summary: string;
}

export function ApplicationDrawerContent({
  app,
  events,
  loading,
  error,
  deleting = false,
  note,
  onNoteChange,
  onStatusChange,
  onDelete,
  onAddNote,
  onClose,
}: {
  app: ApplicationDetail | null;
  events: TimelineEvent[];
  loading: boolean;
  error: string | null;
  deleting?: boolean;
  note: string;
  onNoteChange: (value: string) => void;
  onStatusChange: (status: ApplicationStatus) => void;
  onDelete?: () => void;
  onAddNote: (e: React.FormEvent) => void;
  onClose: () => void;
}) {
  const [showJd, setShowJd] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const hasFullJd = Boolean(app?.jdRaw) && app?.source !== 'email_outreach';

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60">
      <div className="h-full w-full max-w-lg overflow-y-auto border-l border-zinc-800 bg-zinc-950 p-6">
        <div className="flex items-start justify-between gap-3">
          {app ? (
            <div>
              <div className="text-xs text-zinc-400">
                {app.companyName} · {app.appliedMonth} · {app.source}
              </div>
              <h2 className="mt-1 text-xl font-semibold text-zinc-100">{app.roleTitle}</h2>
            </div>
          ) : (
            <h2 className="text-base font-semibold text-zinc-100">Application Details</h2>
          )}
          <div className="flex shrink-0 items-center gap-2">
            {app && onDelete && !confirmDelete && (
              <button
                type="button"
                aria-label="Delete application"
                title="Delete application"
                disabled={deleting}
                onClick={() => setConfirmDelete(true)}
                className="rounded-md p-1.5 text-zinc-400 hover:bg-rose-950/50 hover:text-rose-400 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            {app && onDelete && confirmDelete && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => {
                    setConfirmDelete(false);
                    onDelete();
                  }}
                  className="rounded-md bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                >
                  {deleting ? 'Deleting...' : 'Delete'}
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDelete(false)}
                  className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            )}
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="rounded-md p-1 text-zinc-400 hover:text-zinc-100"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        {!app && loading && (
          <p className="mt-6 text-sm text-zinc-400">Loading application details...</p>
        )}

        {!app && !loading && !error && (
          <p className="mt-6 text-sm text-zinc-400">Application not found.</p>
        )}

        {app && (
          <>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <select
                aria-label="Status"
                value={app.currentStatus}
                onChange={(e) => onStatusChange(e.target.value as ApplicationStatus)}
                className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-100"
              >
                {ApplicationStatusSchema.options.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>

              {app.jobUrl && (
                <a
                  href={app.jobUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:underline"
                >
                  Open Job Posting <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>

            {app.jdSummary && (
              <div className="mt-5 rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 text-sm">
                <p className="text-zinc-300">{app.jdSummary.summary}</p>
                {app.jdSummary.skills?.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {app.jdSummary.skills.map((skill) => (
                      <span
                        key={skill}
                        className="rounded bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {hasFullJd && (
              <div className="mt-5">
                <button
                  type="button"
                  onClick={() => setShowJd((prev) => !prev)}
                  aria-expanded={showJd}
                  className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
                >
                  {showJd ? 'Hide full JD' : 'View full JD'}
                </button>
                {showJd && (
                  <div className="mt-3 max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 text-sm text-zinc-300">
                    {app.jdRaw}
                  </div>
                )}
              </div>
            )}

            <div className="mt-6">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Stage Branch Timeline
              </h3>
              <ol className="mt-3 space-y-3 border-l border-zinc-800 pl-4">
                {events.map((ev) => (
                  <li key={ev.id} className="relative">
                    <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-emerald-500" />
                    <div className="text-xs text-zinc-400">
                      {formatDateTimeUtc(ev.occurredAt)} · {ev.channel} · {ev.eventType}
                    </div>
                    <div className="mt-0.5 text-sm text-zinc-200">{ev.summary}</div>
                  </li>
                ))}
              </ol>

              <form onSubmit={onAddNote} className="mt-4 flex gap-2">
                <input
                  value={note}
                  onChange={(e) => onNoteChange(e.target.value)}
                  placeholder="Add interview note or follow-up..."
                  className="flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-zinc-800 px-3 py-2 text-sm text-zinc-100 hover:bg-zinc-700"
                >
                  Add
                </button>
              </form>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function ApplicationDrawer({
  applicationId,
  onClose,
  onUpdated,
}: {
  applicationId: string | null;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const [app, setApp] = useState<ApplicationDetail | null>(null);
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!applicationId) {
      setApp(null);
      setEvents([]);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setApp(null);
    setEvents([]);
    setLoading(true);
    setError(null);

    fetch(`/api/applications/${applicationId}`)
      .then(async (r) => {
        if (!r.ok) {
          const body = await r.json().catch(() => null);
          throw new Error(formatApiError(body?.error, 'Failed to load application details'));
        }
        return r.json();
      })
      .then((data) => {
        if (cancelled) return;
        setApp(data.application ?? null);
        setEvents(data.events ?? []);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load application');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [applicationId]);

  if (!applicationId) return null;

  async function refreshDetail(id: string) {
    const res = await fetch(`/api/applications/${id}`);
    if (!res.ok) return;
    const refreshed = await res.json();
    setApp(refreshed.application ?? null);
    setEvents(refreshed.events ?? []);
  }

  async function patchField(patch: Partial<{ currentStatus: ApplicationStatus }>) {
    if (!app) return;
    setError(null);
    try {
      const res = await fetch(`/api/applications/${app.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(formatApiError(body?.error, 'Failed to update application'));
        return;
      }
      await refreshDetail(app.id);
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update application');
    }
  }

  async function handleDelete() {
    if (!app || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/applications/${app.id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(formatApiError(body?.error, 'Failed to delete application'));
        return;
      }
      onUpdated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete application');
    } finally {
      setDeleting(false);
    }
  }

  async function addNote(e: React.FormEvent) {
    e.preventDefault();
    if (!app || !note.trim()) return;
    setError(null);
    try {
      const res = await fetch(`/api/applications/${app.id}/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventType: 'note', summary: note.trim() }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(formatApiError(body?.error, 'Failed to add note'));
        return;
      }
      setNote('');
      await refreshDetail(app.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add note');
    }
  }

  return (
    <ApplicationDrawerContent
      app={app}
      events={events}
      loading={loading || (!app && !error)}
      error={error}
      deleting={deleting}
      note={note}
      onNoteChange={setNote}
      onStatusChange={(status) => void patchField({ currentStatus: status })}
      onDelete={() => void handleDelete()}
      onAddNote={addNote}
      onClose={onClose}
    />
  );
}
