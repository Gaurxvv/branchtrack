'use client';

import type { BranchDimension, BranchTreeNode } from '@job-tracker/core';
import { LogOut, RefreshCw, Sparkles } from 'lucide-react';
import { signOut } from 'next-auth/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatApiError } from '@/lib/format-error';
import { AgentCaptureDrawer } from './agent-capture-drawer';
import { ApplicationDrawer } from './application-drawer';
import { BranchExplorer } from './branch-explorer';
import { KpiStrip, type KpiSummary } from './kpi-strip';
import { ApplicationsList } from '@/components/ApplicationsList';
import type { ApplicationRow } from '@/components/ApplicationsList';
import { SourceEffectiveness, type SourceRoiItem } from './source-effectiveness';
import { ReviewQueueDrawer } from './review-queue-drawer';

interface AnalyticsResponse {
  kpis: KpiSummary;
  branchTree: BranchTreeNode[];
  sourceRoi: SourceRoiItem[];
  reviewCount: number;
  syncStatus: {
    gmailConnected: boolean;
    gmailTokenInvalid: boolean;
    lastSyncedAt: string | null;
  };
}

export const SYNC_POLL_INTERVAL_MS = 4_000;
export const IDLE_POLL_INTERVAL_MS = 20_000;
export const FOCUS_REFRESH_THROTTLE_MS = 2_000;

/**
 * Returns the active dashboard polling interval in milliseconds, or `null` when
 * the tab is hidden so background tabs do not waste API/DB requests.
 */
export function getRefreshIntervalMs(syncing: boolean, hidden: boolean): number | null {
  if (hidden) return null;
  return syncing ? SYNC_POLL_INTERVAL_MS : IDLE_POLL_INTERVAL_MS;
}

/**
 * Guards focus/visibility revalidation so rapid back-to-back events do not
 * trigger duplicate refreshes within `FOCUS_REFRESH_THROTTLE_MS`.
 */
export function shouldRefreshOnFocus(
  lastRefreshAt: number,
  now: number,
  hidden: boolean
): boolean {
  if (hidden) return false;
  return now - lastRefreshAt >= FOCUS_REFRESH_THROTTLE_MS;
}

export function DashboardShell({ ownerEmail }: { ownerEmail: string }) {
  const [dims, setDims] = useState<BranchDimension[]>(['source', 'roleCategory', 'currentStatus']);
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isHidden, setIsHidden] = useState(false);
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [agentOpen, setAgentOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [applications, setApplications] = useState<ApplicationRow[]>([]);
  const [appsError, setAppsError] = useState<string | null>(null);
  const lastRefreshAtRef = useRef(0);
  const refreshInFlightRef = useRef(false);

  const loadAnalytics = useCallback(async (dimensions: BranchDimension[]) => {
    setLoadError(null);
    try {
      const res = await fetch(`/api/analytics?dimensions=${dimensions.join(',')}`);
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setLoadError(formatApiError(body?.error, `Failed to load analytics (${res.status})`));
        return;
      }
      setData(await res.json());
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load analytics');
    }
  }, []);

  const loadApplications = useCallback(async () => {
    setAppsError(null);
    try {
      const res = await fetch('/api/applications');
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setAppsError(formatApiError(body?.error, `Failed to load applications (${res.status})`));
        return;
      }
      const body = (await res.json()) as {
        applications?: Array<{
          id: string;
          companyName: string;
          roleTitle: string;
          appliedAt: string;
          source: string;
          jobUrl: string | null;
          gmailThreadId: string | null;
        }>;
      };
      setApplications(
        (body.applications ?? []).map((row) => ({
          id: row.id,
          companyName: row.companyName,
          roleTitle: row.roleTitle,
          appliedAt: row.appliedAt,
          source: row.source,
          jobUrl: row.jobUrl ?? null,
          gmailThreadId: row.gmailThreadId ?? null,
        }))
      );
    } catch (err) {
      setAppsError(err instanceof Error ? err.message : 'Failed to load applications');
    }
  }, []);

  const refreshAll = useCallback(async () => {
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    lastRefreshAtRef.current = Date.now();
    try {
      await Promise.all([loadAnalytics(dims), loadApplications()]);
    } finally {
      refreshInFlightRef.current = false;
    }
  }, [dims, loadAnalytics, loadApplications]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    setIsHidden(document.hidden);

    function handleFocusOrVisible() {
      const hidden = document.hidden;
      setIsHidden(hidden);
      if (shouldRefreshOnFocus(lastRefreshAtRef.current, Date.now(), hidden)) {
        void refreshAll();
      }
    }

    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    return () => {
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
    };
  }, [refreshAll]);

  useEffect(() => {
    const intervalMs = getRefreshIntervalMs(syncing, isHidden);
    if (intervalMs === null) return;
    const timer = window.setInterval(() => {
      void refreshAll();
    }, intervalMs);
    return () => {
      window.clearInterval(timer);
    };
  }, [syncing, isHidden, refreshAll]);

  async function syncGmail() {
    setSyncing(true);
    setSyncError(null);
    try {
      const res = await fetch('/api/sync/gmail', { method: 'POST' });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setSyncError(formatApiError(body?.error, 'Gmail sync failed'));
      }
      await refreshAll();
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
            Review Queue ({data?.reviewCount ?? 0})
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
          <button
            type="button"
            onClick={() => void signOut()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign Out
          </button>
        </div>
      </header>

      {data?.syncStatus.gmailTokenInvalid && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-3 text-sm text-amber-200">
          Your Gmail refresh token expired or was revoked. Sign out and sign back in with Google to
          reconnect Gmail sync.
        </div>
      )}

      {loadError && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-sm text-rose-200">
          {loadError}
        </div>
      )}

      {syncError && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-sm text-rose-200">
          {syncError}
        </div>
      )}

      {appsError && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-sm text-rose-200">
          {appsError}
        </div>
      )}

      {data && <KpiStrip kpis={data.kpis} />}
      {data && (
        <BranchExplorer
          tree={data.branchTree}
          activeDims={dims}
          defaultView="sankey"
          onChangeDims={(nextDims) => {
            setDims(nextDims);
            void loadAnalytics(nextDims);
          }}
          onSelectApp={setSelectedAppId}
        />
      )}
      <ApplicationsList applications={applications} onSelect={setSelectedAppId} />
      {data && <SourceEffectiveness sourceRoi={data.sourceRoi} />}

      <ApplicationDrawer
        applicationId={selectedAppId}
        onClose={() => setSelectedAppId(null)}
        onUpdated={() => void refreshAll()}
      />
      <AgentCaptureDrawer
        open={agentOpen}
        onClose={() => setAgentOpen(false)}
        onIngested={() => void refreshAll()}
      />
      <ReviewQueueDrawer
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        onChanged={() => void refreshAll()}
      />
    </div>
  );
}
