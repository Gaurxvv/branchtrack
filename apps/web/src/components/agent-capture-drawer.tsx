'use client';

import { Sparkles, X } from 'lucide-react';
import { useState } from 'react';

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

  if (!open) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim()) return;
    setLoading(true);
    setResponse(null);
    try {
      const res = await fetch('/api/ingest/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input, mode: 'auto' }),
      });
      const data = await res.json();
      if (data.type === 'answer') {
        setResponse(data.answer);
      } else if (data.type === 'blocked_url') {
        setResponse(data.message);
      } else if (data.type === 'ingest' && data.application) {
        setResponse(
          `${data.action.toUpperCase()}: ${data.application.companyName} — ${data.application.roleTitle} (${data.application.currentStatus})`
        );
        setInput('');
        onIngested();
      } else {
        setResponse(data.error || data.message || 'Done');
      }
    } catch (err) {
      setResponse(err instanceof Error ? err.message : 'Request failed');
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
          <div className="mt-4 rounded-lg border border-zinc-800 bg-zinc-900 p-3 text-sm text-zinc-200">
            {response}
          </div>
        )}
      </div>
    </div>
  );
}
