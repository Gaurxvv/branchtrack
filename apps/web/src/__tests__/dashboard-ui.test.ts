import type { ApplicationRecord, BranchTreeNode } from '@job-tracker/core';
import { buildBranchTree } from '@job-tracker/core';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

// Vitest uses classic JSX transform because tsconfig.json sets "jsx": "preserve" for Next.js.
(globalThis as { React?: typeof React }).React = React;

import { AgentCaptureDrawer, formatAgentResult } from '../components/agent-capture-drawer';
import { ApplicationDrawer, ApplicationDrawerContent } from '../components/application-drawer';
import { BranchExplorer } from '../components/branch-explorer';
import { flattenTreeToFlow } from '../components/branch-flow-graph';
import { BranchSankeyGraph, buildSankeyGraph } from '../components/branch-sankey-graph';
import { BranchTreeTable } from '../components/branch-tree-table';
import {
  DashboardShell,
  FOCUS_REFRESH_THROTTLE_MS,
  getRefreshIntervalMs,
  IDLE_POLL_INTERVAL_MS,
  shouldRefreshOnFocus,
  SYNC_POLL_INTERVAL_MS,
} from '../components/dashboard-shell';
import { KpiStrip } from '../components/kpi-strip';
import { SourceEffectiveness } from '../components/source-effectiveness';
import {
  buildMergeCandidates,
  ReviewQueueDrawer,
  ReviewQueueDrawerContent,
} from '../components/review-queue-drawer';
import { formatApiError } from '../lib/format-error';

function makeApp(overrides: Partial<ApplicationRecord> = {}): ApplicationRecord {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    companyId: '22222222-2222-4222-8222-222222222222',
    companyName: 'Vercel',
    normalizedCompany: 'vercel',
    companyDomain: 'vercel.com',
    roleTitle: 'Senior Frontend Engineer',
    normalizedRole: 'senior frontend engineer',
    roleCategory: 'frontend',
    source: 'linkedin',
    appliedAt: new Date('2026-12-02T12:00:00Z'),
    appliedMonth: '2026-12',
    currentStatus: 'interview',
    jobUrl: 'https://vercel.com/careers/fe',
    gmailThreadId: null,
    needsReview: false,
    ...overrides,
  };
}

describe('SourceEffectiveness rendering', () => {
  it('renders the source table with response rates', () => {
    const html = renderToStaticMarkup(
      React.createElement(SourceEffectiveness, {
        sourceRoi: [
          {
            source: 'linkedin',
            totalApps: 3,
            uniqueCompanies: 2,
            responseCount: 1,
            responseRate: 1 / 3,
            interviewCount: 1,
            offerCount: 0,
          },
        ],
      })
    );

    expect(html).toContain('Source Effectiveness');
    expect(html).toContain('linkedin');
    expect(html).toContain('33%');
  });

  it('renders the empty state', () => {
    const html = renderToStaticMarkup(
      React.createElement(SourceEffectiveness, { sourceRoi: [] })
    );

    expect(html).toContain('No source data yet.');
  });
});

describe('BranchFlowGraph & Branch Explorer components', () => {
  it('handles empty branch trees safely in flattenTreeToFlow', () => {
    expect(flattenTreeToFlow([])).toEqual({ nodes: [], edges: [] });
  });

  it('lays out branch tree nodes and edges with dagre and preserves leaf applicationId', () => {
    const tree: BranchTreeNode[] = buildBranchTree(
      [
        makeApp(),
        makeApp({
          id: '33333333-3333-4333-8333-333333333333',
          companyId: '44444444-4444-4444-8444-444444444444',
          companyName: 'Linear',
          normalizedCompany: 'linear',
          roleTitle: 'Staff Engineer',
          roleCategory: 'fullstack',
          currentStatus: 'applied',
        }),
      ],
      ['appliedMonth', 'roleCategory', 'company']
    );

    const { nodes, edges } = flattenTreeToFlow(tree);
    expect(nodes.length).toBeGreaterThanOrEqual(7);
    expect(edges.length).toBe(nodes.length - 1);

    const leafNode = nodes.find(
      (n) => n.data?.applicationId === '11111111-1111-4111-8111-111111111111'
    );
    expect(leafNode).toBeDefined();
    expect(Number.isFinite(leafNode!.position.x)).toBe(true);
    expect(Number.isFinite(leafNode!.position.y)).toBe(true);
  });

  it('builds a multi-column Sankey layout and renders BranchSankeyGraph', () => {
    const empty = buildSankeyGraph([]);
    expect(empty.nodes).toEqual([]);
    expect(empty.links).toEqual([]);

    const tree: BranchTreeNode[] = buildBranchTree(
      [
        makeApp({ source: 'linkedin', roleCategory: 'frontend', currentStatus: 'interview' }),
        makeApp({
          id: '33333333-3333-4333-8333-333333333333',
          companyId: '44444444-4444-4444-8444-444444444444',
          companyName: 'Linear',
          normalizedCompany: 'linear',
          source: 'email_outreach',
          roleCategory: 'fullstack',
          currentStatus: 'offer',
        }),
      ],
      ['source', 'roleCategory', 'currentStatus']
    );

    const sankey = buildSankeyGraph(tree);
    expect(sankey.totalApps).toBe(2);
    expect(sankey.columns.map((c) => c.label)).toEqual([
      'Source',
      'Role Category',
      'Outcome / Stage',
    ]);
    expect(sankey.nodes.length).toBe(6);
    expect(sankey.links.length).toBe(4);

    const html = renderToStaticMarkup(React.createElement(BranchSankeyGraph, { nodes: tree }));
    expect(html).toContain('Application journey Sankey diagram');
    expect(html).toContain('Linkedin');
    expect(html).toContain('Interview');
  });

  it('renders KpiStrip, BranchTreeTable, and BranchExplorer presets', () => {
    const kpiHtml = renderToStaticMarkup(
      React.createElement(KpiStrip, {
        kpis: {
          uniqueCompanies: 12,
          totalApplications: 18,
          currentMonthApps: 5,
          currentMonthCompanies: 4,
          monthlyTarget: 30,
          responseRate: 0.25,
          activePipeline: 10,
        },
      })
    );
    expect(kpiHtml).toContain('Unique Companies');
    expect(kpiHtml).toContain('5 / 30');
    expect(kpiHtml).toContain('25%');

    const emptyTreeHtml = renderToStaticMarkup(
      React.createElement(BranchTreeTable, { nodes: [], onSelectApp: () => {} })
    );
    expect(emptyTreeHtml).toContain('No applications yet');

    const tree = buildBranchTree([makeApp()], ['appliedMonth', 'roleCategory', 'company']);
    const explorerHtml = renderToStaticMarkup(
      React.createElement(BranchExplorer, {
        tree,
        activeDims: ['appliedMonth', 'roleCategory', 'company'],
        onChangeDims: () => {},
        onSelectApp: () => {},
      })
    );
    expect(explorerHtml).toContain('Month → Role → Company');
    expect(explorerHtml).toContain('Month → Source → Company');
    expect(explorerHtml).toContain('Company → Role → Month');
    expect(explorerHtml).toContain('Branch Tree');
    expect(explorerHtml).toContain('Visual Graph');
    expect(explorerHtml).toContain('2026-12');
    expect(explorerHtml).toContain('frontend');
    expect(explorerHtml).toContain('Vercel');

    const shallowTree = buildBranchTree([makeApp()], ['appliedMonth']);
    const shallowTreeHtml = renderToStaticMarkup(
      React.createElement(BranchTreeTable, { nodes: shallowTree, onSelectApp: () => {} })
    );
    expect(shallowTreeHtml).toContain('Vercel — Senior Frontend Engineer');
    expect(shallowTreeHtml).toContain('interview');
  });

  it('renders drawer components cleanly in closed and open states', () => {
    expect(
      renderToStaticMarkup(
        React.createElement(ApplicationDrawer, {
          applicationId: null,
          onClose: () => {},
          onUpdated: () => {},
        })
      )
    ).toBe('');

    expect(
      renderToStaticMarkup(
        React.createElement(AgentCaptureDrawer, {
          open: false,
          onClose: () => {},
          onIngested: () => {},
        })
      )
    ).toBe('');

    const agentHtml = renderToStaticMarkup(
      React.createElement(AgentCaptureDrawer, {
        open: true,
        onClose: () => {},
        onIngested: () => {},
      })
    );
    expect(agentHtml).toContain('Quick Add / Ask Agent');
    expect(agentHtml).toContain('Run Agent');

    const reviewHtml = renderToStaticMarkup(
      React.createElement(ReviewQueueDrawer, {
        open: true,
        onClose: () => {},
        onChanged: () => {},
      })
    );
    expect(reviewHtml).toContain('Needs Review (0)');
  });

  it('formats 400 Zod flattened object errors and ignored responses safely in AgentCaptureDrawer', () => {
    expect(
      formatApiError(
        {
          formErrors: ['Invalid input'],
          fieldErrors: { input: ['String must contain at least 1 character(s)'] },
        },
        'Fallback'
      )
    ).toBe('Invalid input; input: String must contain at least 1 character(s)');

    const badReq = formatAgentResult(false, 400, {
      error: {
        formErrors: [],
        fieldErrors: { input: ['Required'] },
      },
    });
    expect(badReq.isError).toBe(true);
    expect(typeof badReq.message).toBe('string');
    expect(badReq.message).toContain('Required');

    const ignored = formatAgentResult(true, 200, {
      type: 'ingest',
      action: 'ignored',
    });
    expect(ignored.isError).toBe(false);
    expect(ignored.message).not.toBe('Done');
    expect(ignored.message.toLowerCase()).toContain('ignored');

    const dup = formatAgentResult(true, 200, {
      type: 'ingest',
      action: 'duplicate_ignored',
    });
    expect(dup.isError).toBe(false);
    expect(dup.message).not.toBe('Done');
    expect(dup.message.toLowerCase()).toContain('duplicate');
  });

  it('renders loading/error states, delete button, and omits roleCategory select in ApplicationDrawer', () => {
    const loadingHtml = renderToStaticMarkup(
      React.createElement(ApplicationDrawer, {
        applicationId: '11111111-1111-4111-8111-111111111111',
        onClose: () => {},
        onUpdated: () => {},
      })
    );
    expect(loadingHtml).toContain('Loading');

    const errorHtml = renderToStaticMarkup(
      React.createElement(ApplicationDrawerContent, {
        app: null,
        events: [],
        loading: false,
        error: 'Failed to load application details',
        note: '',
        onNoteChange: () => {},
        onStatusChange: () => {},
        onDelete: () => {},
        onAddNote: (e: React.FormEvent) => e.preventDefault(),
        onClose: () => {},
      })
    );
    expect(errorHtml).toContain('Failed to load application details');
    expect(errorHtml).toContain('aria-label="Close"');

    const detailHtml = renderToStaticMarkup(
      React.createElement(ApplicationDrawerContent, {
        app: {
          id: '11111111-1111-4111-8111-111111111111',
          companyName: 'Vercel',
          roleTitle: 'Senior Frontend Engineer',
          roleCategory: 'frontend',
          source: 'linkedin',
          appliedMonth: '2026-12',
          currentStatus: 'interview',
          jobUrl: 'https://vercel.com/careers/fe',
          jdSummary: null,
        },
        events: [],
        loading: false,
        error: 'Update failed',
        note: '',
        onNoteChange: () => {},
        onStatusChange: () => {},
        onDelete: () => {},
        onAddNote: (e: React.FormEvent) => e.preventDefault(),
        onClose: () => {},
      })
    );
    expect(detailHtml).toContain('Update failed');
    expect(detailHtml).toContain('aria-label="Status"');
    expect(detailHtml).toContain('aria-label="Delete application"');
    expect(detailHtml).not.toContain('aria-label="Role Category"');
  });

  it('renders Review Queue count and Sign Out button in DashboardShell', () => {
    const shellHtml = renderToStaticMarkup(
      React.createElement(DashboardShell, { ownerEmail: 'gaurav@gmail.com' })
    );
    expect(shellHtml).toContain('BranchTrack');
    expect(shellHtml).toContain('Review Queue (0)');
    expect(shellHtml).toContain('Sign Out');
  });

  it('computes smart polling intervals and focus revalidation throttling', () => {
    expect(getRefreshIntervalMs(false, false)).toBe(IDLE_POLL_INTERVAL_MS);
    expect(getRefreshIntervalMs(true, false)).toBe(SYNC_POLL_INTERVAL_MS);
    expect(getRefreshIntervalMs(false, true)).toBeNull();
    expect(getRefreshIntervalMs(true, true)).toBeNull();

    expect(shouldRefreshOnFocus(1_000, 1_000 + FOCUS_REFRESH_THROTTLE_MS - 1, false)).toBe(false);
    expect(shouldRefreshOnFocus(1_000, 1_000 + FOCUS_REFRESH_THROTTLE_MS, false)).toBe(true);
    expect(shouldRefreshOnFocus(1_000, 10_000, true)).toBe(false);
  });

  it('renders merge controls and error state in ReviewQueueDrawer', () => {
    const candidates = buildMergeCandidates(
      [
        {
          id: 'target-1',
          companyName: 'Linear',
          roleTitle: 'Frontend Engineer',
          appliedMonth: '2026-12',
          needsReview: false,
        },
        {
          id: 'item-1',
          companyName: 'Linear',
          roleTitle: 'General Engineering',
          appliedMonth: '2026-12',
          needsReview: true,
        },
      ],
      'item-1'
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0]!.id).toBe('target-1');

    const reviewHtml = renderToStaticMarkup(
      React.createElement(ReviewQueueDrawerContent, {
        items: [
          {
            id: 'item-1',
            companyName: 'Linear',
            roleTitle: 'General Engineering',
            source: 'email_outreach',
            appliedMonth: '2026-12',
            confidence: 0.65,
          },
        ],
        mergeCandidates: candidates,
        mergeTargets: { 'item-1': 'target-1' },
        error: 'Merge target not found',
        loading: false,
        busyId: null,
        onMergeTargetChange: () => {},
        onAction: () => {},
        onClose: () => {},
      })
    );
    expect(reviewHtml).toContain('Needs Review (1)');
    expect(reviewHtml).toContain('Merge target not found');
    expect(reviewHtml).toContain('Linear — Frontend Engineer (2026-12)');
    expect(reviewHtml).toContain('Merge');
  });
});
