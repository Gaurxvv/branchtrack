'use client';

import type { BranchDimension, BranchTreeNode } from '@job-tracker/core';
import { RefreshCw, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { AgentCaptureDrawer } from './agent-capture-drawer';
import { ApplicationDrawer } from './application-drawer';
import { BranchExplorer } from './branch-explorer';
import { KpiStrip, type KpiSummary } from './kpi-strip';
import { MonthlyCharts, type MonthlySeriesItem, type SourceRoiItem } from './monthly-charts';
import { ReviewQueueDrawer } from './review-queue-drawer';

interface AnalyticsResponse {
  kpis: KpiSummary;
  branchTree: BranchTreeNode[];
  monthlySeries: MonthlySeriesItem[];
  sourceRoi: SourceRoiItem[];
  syncStatus: {
    gmailConnected: boolean;
    gmailTokenInvalid: boolean;
    lastSyncedAt: string | null;
  };
}

export function DashboardShell({ ownerEmail }: { ownerEmail: string }) {
  const [dims, setDims] = useState<BranchDimension[]>(['appliedMonth', 'roleCategory', 'company']);
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [agentOpen, setAgentOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);

  const loadAnalytics = useCallback(async (dimensions: BranchDimension[]) => {
    const res = await fetch(`/api/analytics?dimensions=${dimensions.join(',')}`);
    if (res.ok) setData(await res.json());
  }, []);

  useEffect(() => {
    void loadAnalytics(dims);
  }, [dims, loadAnalytics]);

  async function syncGmail() {
    setSyncing(true);
    setSyncError(null);
    try {
      const res = await fetch('/api/sync/gmail', { method: 'POST' });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setSyncError(body?.error || 'Gmail sync failed');
      }
      await loadAnalytics(dims);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Gmail sync failed');
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">BranchTrack</h1>
          <p className="text-xs text-zinc-400">Signed in as {ownerEmail}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setReviewOpen(true)}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
          >
            Review Queue
          </button>
          <button
            type="button"
            onClick={syncGmail}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing Gmail...' : 'Sync Gmail'}
          </button>
          <button
            type="button"
            onClick={() => setAgentOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-medium text-zinc-950 hover:bg-emerald-400"
          >
            <Sparkles className="h-3.5 w-3.5" /> Quick Add / Ask Agent
          </button>
        </div>
      </header>

      {data?.syncStatus.gmailTokenInvalid && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-3 text-sm text-amber-200">
          Your Gmail refresh token expired or was revoked. Sign out and sign back in with Google to
          reconnect Gmail sync.
        </div>
      )}

      {syncError && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-sm text-rose-200">
          {syncError}
        </div>
      )}

      {data && (
        <>
          <KpiStrip kpis={data.kpis} />
          <BranchExplorer
            tree={data.branchTree}
            activeDims={dims}
            onChangeDims={setDims}
            onSelectApp={setSelectedAppId}
          />
          <MonthlyCharts monthlySeries={data.monthlySeries} sourceRoi={data.sourceRoi} />
        </>
      )}

      <ApplicationDrawer
        applicationId={selectedAppId}
        onClose={() => setSelectedAppId(null)}
        onUpdated={() => loadAnalytics(dims)}
      />
      <AgentCaptureDrawer
        open={agentOpen}
        onClose={() => setAgentOpen(false)}
        onIngested={() => loadAnalytics(dims)}
      />
      <ReviewQueueDrawer
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        onChanged={() => loadAnalytics(dims)}
      />
    </div>
  );
}
