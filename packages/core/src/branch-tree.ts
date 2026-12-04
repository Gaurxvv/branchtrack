import type {
  ApplicationRecord,
  ApplicationSource,
  ApplicationStatus,
  BranchDimension,
} from './schemas';

/** Node in the hierarchical branch-tree view or leaf application entry. */
export interface BranchTreeNode {
  id: string;
  label: string;
  dimension: BranchDimension | 'application';
  totalApps: number;
  uniqueCompanies: number;
  responseCount: number;
  statusCounts: Partial<Record<ApplicationStatus, number>>;
  children: BranchTreeNode[];
  application?: ApplicationRecord;
}

const RESPONSE_STATUSES = new Set<ApplicationStatus>([
  'screening',
  'assignment',
  'interview',
  'offer',
]);

const TERMINAL_INACTIVE = new Set<ApplicationStatus>(['rejected', 'ghosted', 'withdrawn']);

function getDimensionValue(app: ApplicationRecord, dim: BranchDimension): string {
  switch (dim) {
    case 'appliedMonth':
      return app.appliedMonth;
    case 'roleCategory':
      return app.roleCategory;
    case 'source':
      return app.source;
    case 'company':
      return app.companyName;
    case 'currentStatus':
      return app.currentStatus;
  }
}

function summarizeApps(apps: ApplicationRecord[]) {
  const companies = new Set<string>();
  const statusCounts: Partial<Record<ApplicationStatus, number>> = {};
  let responseCount = 0;

  for (const app of apps) {
    companies.add(app.companyId);
    statusCounts[app.currentStatus] = (statusCounts[app.currentStatus] ?? 0) + 1;
    if (RESPONSE_STATUSES.has(app.currentStatus)) responseCount += 1;
  }

  return {
    totalApps: apps.length,
    uniqueCompanies: companies.size,
    responseCount,
    statusCounts,
  };
}

/** Builds a recursive branch tree grouped by the requested dimension order. */
export function buildBranchTree(
  apps: ApplicationRecord[],
  dimensions: BranchDimension[],
  parentId = 'root'
): BranchTreeNode[] {
  if (dimensions.length === 0) {
    return [...apps]
      .sort((a, b) => b.appliedAt.getTime() - a.appliedAt.getTime())
      .map((app) => ({
        id: `${parentId}::app:${app.id}`,
        label: `${app.companyName} — ${app.roleTitle}`,
        dimension: 'application',
        totalApps: 1,
        uniqueCompanies: 1,
        responseCount: RESPONSE_STATUSES.has(app.currentStatus) ? 1 : 0,
        statusCounts: { [app.currentStatus]: 1 },
        children: [],
        application: app,
      }));
  }

  const [head, ...rest] = dimensions;
  const groups = new Map<string, ApplicationRecord[]>();
  for (const app of apps) {
    const key = getDimensionValue(app, head);
    const list = groups.get(key) ?? [];
    list.push(app);
    groups.set(key, list);
  }

  const sortedEntries = Array.from(groups.entries()).sort(([a], [b]) =>
    // Show most recent months first; sort other categorical dimensions alphabetically.
    head === 'appliedMonth' ? b.localeCompare(a) : a.localeCompare(b)
  );

  return sortedEntries.map(([label, groupApps]) => {
    const id = `${parentId}::${head}:${label}`;
    const stats = summarizeApps(groupApps);
    return {
      id,
      label,
      dimension: head,
      ...stats,
      children: buildBranchTree(groupApps, rest, id),
    };
  });
}

/** Computes top-level KPI metrics across all applications and the target month. */
export function computeKpiSummary(
  apps: ApplicationRecord[],
  currentMonth: string,
  monthlyTarget: number
) {
  const allCompanies = new Set(apps.map((a) => a.companyId));
  const monthApps = apps.filter((a) => a.appliedMonth === currentMonth);
  const monthCompanies = new Set(monthApps.map((a) => a.companyId));
  const responses = apps.filter((a) => RESPONSE_STATUSES.has(a.currentStatus)).length;
  const activePipeline = apps.filter((a) => !TERMINAL_INACTIVE.has(a.currentStatus)).length;

  return {
    uniqueCompanies: allCompanies.size,
    totalApplications: apps.length,
    currentMonthApps: monthApps.length,
    currentMonthCompanies: monthCompanies.size,
    monthlyTarget,
    responseRate: apps.length === 0 ? 0 : responses / apps.length,
    activePipeline,
  };
}

/** Aggregates application volume, distinct companies, and breakdowns per month. */
export function computeMonthlySeries(apps: ApplicationRecord[]) {
  const byMonth = new Map<string, ApplicationRecord[]>();
  for (const app of apps) {
    const list = byMonth.get(app.appliedMonth) ?? [];
    list.push(app);
    byMonth.set(app.appliedMonth, list);
  }

  return Array.from(byMonth.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, items]) => {
      const companies = new Set(items.map((i) => i.companyId));
      const byRoleCategory: Record<string, number> = {};
      const bySource: Record<string, number> = {};
      const byStatus: Record<string, number> = {};

      for (const item of items) {
        byRoleCategory[item.roleCategory] = (byRoleCategory[item.roleCategory] ?? 0) + 1;
        bySource[item.source] = (bySource[item.source] ?? 0) + 1;
        byStatus[item.currentStatus] = (byStatus[item.currentStatus] ?? 0) + 1;
      }

      return {
        month,
        totalApps: items.length,
        uniqueCompanies: companies.size,
        byRoleCategory,
        bySource,
        byStatus,
      };
    });
}

/** Computes response, interview, and offer ROI metrics grouped by application source. */
export function computeSourceRoi(apps: ApplicationRecord[]) {
  const bySource = new Map<ApplicationSource, ApplicationRecord[]>();
  for (const app of apps) {
    const list = bySource.get(app.source) ?? [];
    list.push(app);
    bySource.set(app.source, list);
  }

  return Array.from(bySource.entries())
    .map(([source, items]) => {
      const companies = new Set(items.map((i) => i.companyId));
      const responseCount = items.filter((i) => RESPONSE_STATUSES.has(i.currentStatus)).length;
      const interviewCount = items.filter(
        (i) => i.currentStatus === 'interview' || i.currentStatus === 'offer'
      ).length;
      const offerCount = items.filter((i) => i.currentStatus === 'offer').length;

      return {
        source,
        totalApps: items.length,
        uniqueCompanies: companies.size,
        responseCount,
        responseRate: items.length === 0 ? 0 : responseCount / items.length,
        interviewCount,
        offerCount,
      };
    })
    .sort((a, b) => b.totalApps - a.totalApps);
}
