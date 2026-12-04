import { describe, expect, it } from 'vitest';
import {
  buildBranchTree,
  computeKpiSummary,
  computeMonthlySeries,
  computeSourceRoi,
} from '../branch-tree';
import type { ApplicationRecord } from '../schemas';

const sampleApps: ApplicationRecord[] = [
  {
    id: '1',
    companyId: 'c-vercel',
    companyName: 'Vercel',
    normalizedCompany: 'vercel',
    companyDomain: 'vercel.com',
    roleTitle: 'Frontend Engineer',
    normalizedRole: 'frontend engineer',
    roleCategory: 'frontend',
    source: 'linkedin',
    appliedAt: new Date('2026-12-01T10:00:00Z'),
    appliedMonth: '2026-12',
    currentStatus: 'interview',
    jobUrl: null,
    gmailThreadId: null,
    needsReview: false,
  },
  {
    id: '2',
    companyId: 'c-vercel',
    companyName: 'Vercel',
    normalizedCompany: 'vercel',
    companyDomain: 'vercel.com',
    roleTitle: 'AI Engineer',
    normalizedRole: 'ai engineer',
    roleCategory: 'ai_ml',
    source: 'email_outreach',
    appliedAt: new Date('2026-12-02T10:00:00Z'),
    appliedMonth: '2026-12',
    currentStatus: 'applied',
    jobUrl: null,
    gmailThreadId: null,
    needsReview: false,
  },
  {
    id: '3',
    companyId: 'c-linear',
    companyName: 'Linear',
    normalizedCompany: 'linear',
    companyDomain: 'linear.app',
    roleTitle: 'Product Engineer',
    normalizedRole: 'product engineer',
    roleCategory: 'fullstack',
    source: 'wellfound',
    appliedAt: new Date('2026-11-15T10:00:00Z'),
    appliedMonth: '2026-11',
    currentStatus: 'offer',
    jobUrl: null,
    gmailThreadId: null,
    needsReview: false,
  },
];

describe('branch-tree aggregators', () => {
  it('builds hierarchical branch tree with accurate uniqueCompanies counts', () => {
    const tree = buildBranchTree(sampleApps, ['appliedMonth', 'roleCategory', 'company']);
    expect(tree).toHaveLength(2);
    expect(tree.map((n) => n.label)).toEqual(['2026-12', '2026-11']);

    const dec = tree.find((n) => n.label === '2026-12')!;
    expect(dec.totalApps).toBe(2);
    expect(dec.uniqueCompanies).toBe(1); // both roles are at Vercel
    expect(dec.responseCount).toBe(1);
    expect(dec.statusCounts).toEqual({ interview: 1, applied: 1 });
    expect(dec.children).toHaveLength(2);

    const aiNode = dec.children.find((n) => n.label === 'ai_ml')!;
    expect(aiNode.children[0].dimension).toBe('company');
    expect(aiNode.children[0].children[0].dimension).toBe('application');
    expect(aiNode.children[0].children[0].application?.id).toBe('2');
  });

  it('supports empty dimensions and empty apps list', () => {
    expect(buildBranchTree([], ['appliedMonth'])).toEqual([]);
    const leaves = buildBranchTree(sampleApps, []);
    expect(leaves).toHaveLength(3);
    expect(leaves.map((l) => l.application?.id)).toEqual(['2', '1', '3']);
    expect(leaves[0].label).toBe('Vercel — AI Engineer');
  });

  it('supports source and currentStatus dimensions', () => {
    const tree = buildBranchTree(sampleApps, ['source', 'currentStatus']);
    expect(tree.map((n) => n.label)).toEqual(['email_outreach', 'linkedin', 'wellfound']);
    const linkedin = tree.find((n) => n.label === 'linkedin')!;
    expect(linkedin.children[0].label).toBe('interview');
  });

  it('computes KPI summary', () => {
    const kpis = computeKpiSummary(sampleApps, '2026-12', 30);
    expect(kpis.uniqueCompanies).toBe(2);
    expect(kpis.totalApplications).toBe(3);
    expect(kpis.currentMonthApps).toBe(2);
    expect(kpis.currentMonthCompanies).toBe(1);
    expect(kpis.monthlyTarget).toBe(30);
    expect(kpis.responseRate).toBeCloseTo(2 / 3);
    expect(kpis.activePipeline).toBe(3);
  });

  it('handles empty apps and terminal inactive statuses in KPI summary', () => {
    const emptyKpi = computeKpiSummary([], '2026-12', 25);
    expect(emptyKpi).toEqual({
      uniqueCompanies: 0,
      totalApplications: 0,
      currentMonthApps: 0,
      currentMonthCompanies: 0,
      monthlyTarget: 25,
      responseRate: 0,
      activePipeline: 0,
    });

    const withTerminals: ApplicationRecord[] = [
      ...sampleApps,
      { ...sampleApps[0], id: '4', currentStatus: 'rejected' },
      { ...sampleApps[0], id: '5', currentStatus: 'ghosted' },
      { ...sampleApps[0], id: '6', currentStatus: 'withdrawn' },
    ];
    const kpi = computeKpiSummary(withTerminals, '2026-12', 30);
    expect(kpi.totalApplications).toBe(6);
    expect(kpi.uniqueCompanies).toBe(2);
    expect(kpi.activePipeline).toBe(3);
  });

  it('computes monthly series and source ROI', () => {
    const monthly = computeMonthlySeries(sampleApps);
    expect(monthly.map((m) => m.month)).toEqual(['2026-11', '2026-12']);
    expect(monthly[1].uniqueCompanies).toBe(1);
    expect(monthly[1].byRoleCategory).toEqual({ frontend: 1, ai_ml: 1 });
    expect(monthly[1].bySource).toEqual({ linkedin: 1, email_outreach: 1 });
    expect(monthly[1].byStatus).toEqual({ interview: 1, applied: 1 });

    const roi = computeSourceRoi(sampleApps);
    const wf = roi.find((r) => r.source === 'wellfound')!;
    expect(wf.offerCount).toBe(1);
    expect(wf.interviewCount).toBe(1);
    expect(wf.responseRate).toBe(1);

    const multiSameCompanySameSource: ApplicationRecord[] = [
      sampleApps[0],
      { ...sampleApps[1], id: '2b', source: 'linkedin', currentStatus: 'screening' },
    ];
    const liRoi = computeSourceRoi(multiSameCompanySameSource);
    expect(liRoi).toHaveLength(1);
    expect(liRoi[0].totalApps).toBe(2);
    expect(liRoi[0].uniqueCompanies).toBe(1);
    expect(liRoi[0].responseCount).toBe(2);
    expect(liRoi[0].interviewCount).toBe(1);
    expect(liRoi[0].offerCount).toBe(0);
  });
});
