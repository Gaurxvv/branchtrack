'use client';

import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export type MonthlyChartStackBy = 'overview' | 'roleCategory' | 'source' | 'status';

export interface MonthlySeriesItem {
  month: string;
  totalApps: number;
  uniqueCompanies: number;
  byRoleCategory?: Record<string, number>;
  bySource?: Record<string, number>;
  byStatus?: Record<string, number>;
}

export interface SourceRoiItem {
  source: string;
  totalApps: number;
  uniqueCompanies: number;
  responseCount: number;
  responseRate: number;
  interviewCount: number;
  offerCount: number;
}

const STACK_OPTIONS: Array<{ value: MonthlyChartStackBy; label: string }> = [
  { value: 'overview', label: 'Overview' },
  { value: 'roleCategory', label: 'Role Category' },
  { value: 'source', label: 'Source' },
  { value: 'status', label: 'Status' },
];

const STACK_COLORS = [
  '#10b981',
  '#38bdf8',
  '#a78bfa',
  '#f59e0b',
  '#f43f5e',
  '#14b8a6',
  '#ec4899',
  '#84cc16',
  '#6366f1',
];

function getBreakdownField(
  item: MonthlySeriesItem,
  stackBy: Exclude<MonthlyChartStackBy, 'overview'>
): Record<string, number> {
  if (stackBy === 'roleCategory') return item.byRoleCategory ?? {};
  if (stackBy === 'source') return item.bySource ?? {};
  return item.byStatus ?? {};
}

export function formatCategoryLabel(key: string): string {
  return key.replace(/_/g, ' ');
}

/** Transforms monthly analytics rows into flat Recharts data and ordered series keys. */
export function buildMonthlyChartSeries(
  monthlySeries: MonthlySeriesItem[],
  stackBy: MonthlyChartStackBy
): {
  data: Array<Record<string, string | number>>;
  keys: string[];
} {
  if (stackBy === 'overview') {
    return {
      data: monthlySeries.map((item) => ({
        month: item.month,
        totalApps: item.totalApps,
        uniqueCompanies: item.uniqueCompanies,
      })),
      keys: ['totalApps', 'uniqueCompanies'],
    };
  }

  const totals = new Map<string, number>();
  for (const item of monthlySeries) {
    const breakdown = getBreakdownField(item, stackBy);
    for (const [key, count] of Object.entries(breakdown)) {
      totals.set(key, (totals.get(key) ?? 0) + count);
    }
  }

  const keys = Array.from(totals.entries())
    .sort(([keyA, countA], [keyB, countB]) => countB - countA || keyA.localeCompare(keyB))
    .map(([key]) => key);

  const data = monthlySeries.map((item) => {
    const breakdown = getBreakdownField(item, stackBy);
    const row: Record<string, string | number> = { month: item.month };
    for (const key of keys) {
      row[key] = breakdown[key] ?? 0;
    }
    return row;
  });

  return { data, keys };
}

export function MonthlyCharts({
  monthlySeries,
  sourceRoi,
}: {
  monthlySeries: MonthlySeriesItem[];
  sourceRoi: SourceRoiItem[];
}) {
  const [stackBy, setStackBy] = useState<MonthlyChartStackBy>('overview');
  const { data: chartData, keys: stackedKeys } = useMemo(
    () => buildMonthlyChartSeries(monthlySeries, stackBy),
    [monthlySeries, stackBy]
  );

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-zinc-200">
            Monthly Applications vs Unique Companies
          </h3>

          <div
            role="group"
            aria-label="Stack chart by"
            className="flex flex-wrap rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-xs"
          >
            {STACK_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setStackBy(option.value)}
                className={`rounded-md px-2.5 py-1 transition-colors ${
                  stackBy === option.value
                    ? 'bg-emerald-500 font-medium text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
              <XAxis dataKey="month" stroke="#a1a1aa" fontSize={12} />
              <YAxis stroke="#a1a1aa" fontSize={12} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#18181b',
                  border: '1px solid #3f3f46',
                  borderRadius: 8,
                }}
              />
              {stackBy === 'overview' ? (
                <>
                  <Bar
                    dataKey="totalApps"
                    name="Applications"
                    fill="#10b981"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="uniqueCompanies"
                    name="Unique Companies"
                    fill="#38bdf8"
                    radius={[4, 4, 0, 0]}
                  />
                </>
              ) : (
                <>
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {stackedKeys.map((key, index) => (
                    <Bar
                      key={key}
                      dataKey={key}
                      name={formatCategoryLabel(key)}
                      stackId="a"
                      fill={STACK_COLORS[index % STACK_COLORS.length]}
                      radius={index === stackedKeys.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                    />
                  ))}
                </>
              )}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
        <h3 className="text-sm font-semibold text-zinc-200">Source Effectiveness</h3>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-zinc-800 text-zinc-400">
              <tr>
                <th className="py-2">Source</th>
                <th className="py-2">Apps</th>
                <th className="py-2">Companies</th>
                <th className="py-2">Response</th>
                <th className="py-2">Interviews</th>
                <th className="py-2">Offers</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60 text-zinc-200">
              {sourceRoi.map((row) => (
                <tr key={row.source}>
                  <td className="py-2 font-medium">{row.source}</td>
                  <td className="py-2">{row.totalApps}</td>
                  <td className="py-2">{row.uniqueCompanies}</td>
                  <td className="py-2">{Math.round(row.responseRate * 100)}%</td>
                  <td className="py-2">{row.interviewCount}</td>
                  <td className="py-2">{row.offerCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
