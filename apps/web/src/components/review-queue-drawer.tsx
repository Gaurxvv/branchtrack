'use client';

import { X } from 'lucide-react';
import { useEffect, useState } from 'react';

interface ReviewItem {
  id: string;
  companyName: string;
  roleTitle: string;
  source: string;
  appliedMonth: string;
  confidence: number;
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

  async function load() {
    const res = await fetch('/api/review');
    if (!res.ok) return;
    const data = await res.json();
    setItems(data.items ?? []);
  }

  useEffect(() => {
    if (open) {
      void load();
    }
  }, [open]);

  if (!open) return null;

  async function act(applicationId: string, action: 'confirm' | 'dismiss') {
    const res = await fetch('/api/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ applicationId, action }),
    });
    if (!res.ok) return;
    await load();
    onChanged();
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60">
      <div className="h-full w-full max-w-md overflow-y-auto border-l border-zinc-800 bg-zinc-950 p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-100">Needs Review ({items.length})</h2>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-zinc-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 space-y-3">
          {items.length === 0 && (
            <p className="text-sm text-zinc-500">All caught up—no low-confidence captures.</p>
          )}
          {items.map((item) => (
            <div key={item.id} className="rounded-lg border border-zinc-800 bg-zinc-900 p-3">
              <div className="text-sm font-medium text-zinc-100">
                {item.companyName} — {item.roleTitle}
              </div>
              <div className="mt-1 text-xs text-zinc-400">
                {item.source} · {item.appliedMonth} · confidence {Math.round(item.confidence * 100)}%
              </div>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => act(item.id, 'confirm')}
                  className="rounded bg-emerald-500 px-2.5 py-1 text-xs font-medium text-zinc-950"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => act(item.id, 'dismiss')}
                  className="rounded bg-zinc-800 px-2.5 py-1 text-xs text-zinc-300"
                >
                  Dismiss
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
