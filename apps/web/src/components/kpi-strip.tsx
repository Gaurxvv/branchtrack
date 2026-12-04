'use client';

export interface KpiSummary {
  uniqueCompanies: number;
  totalApplications: number;
  currentMonthApps: number;
  currentMonthCompanies: number;
  monthlyTarget: number;
  responseRate: number;
  activePipeline: number;
}

export function KpiStrip({ kpis }: { kpis: KpiSummary }) {
  const cards = [
    {
      label: 'Unique Companies',
      value: String(kpis.uniqueCompanies),
      sub: `${kpis.totalApplications} total applications`,
    },
    {
      label: 'This Month',
      value: `${kpis.currentMonthApps} / ${kpis.monthlyTarget}`,
      sub: `${kpis.currentMonthCompanies} unique companies`,
    },
    {
      label: 'Response Rate',
      value: `${Math.round(kpis.responseRate * 100)}%`,
      sub: 'Screens, OAs, interviews & offers',
    },
    {
      label: 'Active Pipeline',
      value: String(kpis.activePipeline),
      sub: 'Excluding rejected / ghosted',
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map((card) => (
        <div
          key={card.label}
          className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4"
        >
          <div className="text-xs font-medium uppercase tracking-wider text-zinc-400">
            {card.label}
          </div>
          <div className="mt-1 text-2xl font-semibold text-zinc-100">{card.value}</div>
          <div className="mt-1 text-xs text-zinc-500">{card.sub}</div>
        </div>
      ))}
    </div>
  );
}
