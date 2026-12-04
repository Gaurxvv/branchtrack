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
import { BranchTreeTable } from '../components/branch-tree-table';
import { DashboardShell } from '../components/dashboard-shell';
import { KpiStrip } from '../components/kpi-strip';
import {
  buildMonthlyChartSeries,
  MonthlyCharts,
  type MonthlySeriesItem,
} from '../components/monthly-charts';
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

describe('MonthlyCharts helpers and rendering', () => {
  const sampleSeries: MonthlySeriesItem[] = [
    {
      month: '2026-11',
      totalApps: 3,
      uniqueCompanies: 2,
      byRoleCategory: { frontend: 2, fullstack: 1 },
      bySource: { linkedin: 2, referral: 1 },
      byStatus: { applied: 2, screening: 1 },
    },
    {
      month: '2026-12',
      totalApps: 4,
      uniqueCompanies: 3,
      byRoleCategory: { frontend: 1, ai_ml: 3 },
      bySource: { company_site: 3, linkedin: 1 },
      byStatus: { applied: 1, interview: 3 },
    },
  ];

  it('builds overview series with totalApps and uniqueCompanies', () => {
    const result = buildMonthlyChartSeries(sampleSeries, 'overview');
    expect(result.keys).toEqual(['totalApps', 'uniqueCompanies']);
    expect(result.data).toEqual([
      { month: '2026-11', totalApps: 3, uniqueCompanies: 2 },
      { month: '2026-12', totalApps: 4, uniqueCompanies: 3 },
    ]);
  });

  it('builds stacked series by roleCategory, source, and status with zero-filled missing keys', () => {
    const byRole = buildMonthlyChartSeries(sampleSeries, 'roleCategory');
    expect(byRole.keys).toEqual(['ai_ml', 'frontend', 'fullstack']);
    expect(byRole.data).toEqual([
      { month: '2026-11', ai_ml: 0, frontend: 2, fullstack: 1 },
      { month: '2026-12', ai_ml: 3, frontend: 1, fullstack: 0 },
    ]);

    const bySource = buildMonthlyChartSeries(sampleSeries, 'source');
    expect(bySource.keys).toEqual(['company_site', 'linkedin', 'referral']);
    expect(bySource.data[0]).toEqual({
      month: '2026-11',
      company_site: 0,
      linkedin: 2,
      referral: 1,
    });

    const byStatus = buildMonthlyChartSeries(sampleSeries, 'status');
    expect(byStatus.keys).toEqual(['applied', 'interview', 'screening']);
    expect(byStatus.data[1]).toEqual({
      month: '2026-12',
      applied: 1,
      interview: 3,
      screening: 0,
    });
  });

  it('renders MonthlyCharts stack-by toggle buttons and source ROI table', () => {
    const html = renderToStaticMarkup(
      React.createElement(MonthlyCharts, {
        monthlySeries: sampleSeries,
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

    expect(html).toContain('Overview');
    expect(html).toContain('Role Category');
    expect(html).toContain('Source');
    expect(html).toContain('Status');
    expect(html).toContain('Source Effectiveness');
    expect(html).toContain('linkedin');
    expect(html).toContain('33%');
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

  it('renders loading/error states and roleCategory select in ApplicationDrawer', () => {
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
        onRoleCategoryChange: () => {},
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
        onRoleCategoryChange: () => {},
        onAddNote: (e: React.FormEvent) => e.preventDefault(),
        onClose: () => {},
      })
    );
    expect(detailHtml).toContain('Update failed');
    expect(detailHtml).toContain('aria-label="Role Category"');
    expect(detailHtml).toContain('ai_ml');
    expect(detailHtml).toContain('fullstack');
  });

  it('renders Review Queue count and Sign Out button in DashboardShell', () => {
    const shellHtml = renderToStaticMarkup(
      React.createElement(DashboardShell, { ownerEmail: 'gaurav@gmail.com' })
    );
    expect(shellHtml).toContain('BranchTrack');
    expect(shellHtml).toContain('Review Queue (0)');
    expect(shellHtml).toContain('Sign Out');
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
