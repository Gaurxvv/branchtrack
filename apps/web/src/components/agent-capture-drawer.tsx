'use client';

import { Sparkles, X } from 'lucide-react';
import { useState } from 'react';
import { formatApiError } from '@/lib/format-error';

export interface AgentOutcome {
  message: string;
  isError: boolean;
  clearInput: boolean;
  refresh: boolean;
}

/**
 * Formats HTTP and JSON responses from `/api/ingest/agent` into safe display text,
 * ensuring Zod error objects and ignored actions never crash JSX or show `'Done'`.
 */
export function formatAgentResult(
  ok: boolean,
  status: number,
  data: Record<string, unknown> | null
): AgentOutcome {
  if (!ok) {
    return {
      message: formatApiError(data?.error ?? data?.message, `Request failed (${status})`),
      isError: true,
      clearInput: false,
      refresh: false,
    };
  }
  if (data?.type === 'answer' && typeof data.answer === 'string') {
    return { message: data.answer, isError: false, clearInput: false, refresh: false };
  }
  if (data?.type === 'blocked_url' && typeof data.message === 'string') {
    return { message: data.message, isError: true, clearInput: false, refresh: false };
  }
  if (data?.type === 'error' && typeof data.message === 'string') {
    return { message: data.message, isError: true, clearInput: false, refresh: false };
  }
  if (data?.type === 'ingest') {
    if (data.action === 'ignored') {
      return {
        message: 'Ignored: input did not appear to be a job application.',
        isError: false,
        clearInput: false,
        refresh: false,
      };
    }
    if (data.action === 'duplicate_ignored') {
      return {
        message: 'Duplicate ignored: this application capture is already tracked.',
        isError: false,
        clearInput: false,
        refresh: false,
      };
    }
    if (data.application && typeof data.application === 'object') {
      const app = data.application as {
        companyName?: string;
        roleTitle?: string;
        currentStatus?: string;
      };
      const actionLabel = String(data.action ?? 'saved').toUpperCase();
      return {
        message: `${actionLabel}: ${app.companyName ?? 'Unknown'} — ${app.roleTitle ?? 'Unknown'} (${app.currentStatus ?? 'applied'})`,
        isError: false,
        clearInput: true,
        refresh: true,
      };
    }
  }
  if (data?.error !== undefined) {
    return {
      message: formatApiError(data.error, 'Request failed'),
      isError: true,
      clearInput: false,
      refresh: false,
    };
  }
  return {
    message: typeof data?.message === 'string' ? data.message : 'Done',
    isError: false,
    clearInput: false,
    refresh: false,
  };
}

export function AgentCaptureDrawer({
  open,
  onClose,
  onIngested,
}: {
  open: boolean;
  onClose: () => void;
  onIngested: () => void;
}) {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [response, setResponse] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);

  if (!open) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim()) return;
    setLoading(true);
    setResponse(null);
    setIsError(false);
    try {
      const res = await fetch('/api/ingest/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input, mode: 'auto' }),
      });
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const outcome = formatAgentResult(res.ok, res.status, data);
      setResponse(outcome.message);
      setIsError(outcome.isError);
      if (outcome.clearInput) setInput('');
      if (outcome.refresh) onIngested();
    } catch (err) {
      setResponse(err instanceof Error ? err.message : 'Request failed');
      setIsError(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-xl rounded-xl border border-zinc-800 bg-zinc-950 p-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Sparkles className="h-4 w-4 text-emerald-400" /> Quick Add / Ask Agent
          </div>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-zinc-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={submit} className="mt-4 space-y-3">
          <textarea
            rows={5}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Paste a job URL, full JD text, cold email note, or ask: 'How many companies did I apply to last month?'"
            className="w-full rounded-lg border border-zinc-700 bg-zinc-900 p-3 text-sm text-zinc-100"
          />
          <div className="flex justify-end gap-2">
            <button
              type="submit"
              disabled={loading}
              className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {loading ? 'Working...' : 'Run Agent'}
            </button>
          </div>
        </form>

        {response && (
          <div
            className={`mt-4 rounded-lg border p-3 text-sm ${
              isError
                ? 'border-rose-500/40 bg-rose-950/30 text-rose-200'
                : 'border-zinc-800 bg-zinc-900 text-zinc-200'
            }`}
          >
            {response}
          </div>
        )}
      </div>
    </div>
  );
}
