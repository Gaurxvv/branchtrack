export interface SourceRoiItem {
  source: string;
  totalApps: number;
  uniqueCompanies: number;
  responseCount: number;
  responseRate: number;
  interviewCount: number;
  offerCount: number;
}

export function formatCategoryLabel(key: string): string {
  return key.replace(/_/g, ' ');
}

export function SourceEffectiveness({ sourceRoi }: { sourceRoi: SourceRoiItem[] }) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
      <h3 className="text-sm font-semibold text-zinc-100">Source Effectiveness</h3>
      <p className="mt-0.5 text-xs text-zinc-500">Response rate by application source</p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-zinc-800 text-zinc-400">
            <tr>
              <th className="py-2 pr-3 font-medium">Source</th>
              <th className="py-2 pr-3 text-right font-medium">Apps</th>
              <th className="py-2 pr-3 text-right font-medium">Companies</th>
              <th className="py-2 pr-3 text-right font-medium">Response</th>
              <th className="py-2 pr-3 text-right font-medium">Interviews</th>
              <th className="py-2 text-right font-medium">Offers</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/60 text-zinc-200">
            {sourceRoi.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-6 text-center text-zinc-500">
                  No source data yet.
                </td>
              </tr>
            ) : (
              sourceRoi.map((row) => (
                <tr key={row.source} className="hover:bg-zinc-800/30">
                  <td className="py-2 pr-3 font-medium">{formatCategoryLabel(row.source)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{row.totalApps}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{row.uniqueCompanies}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    <span
                      className={`inline-flex rounded px-1.5 py-0.5 ${
                        row.responseRate > 0
                          ? 'bg-emerald-500/10 text-emerald-300'
                          : 'text-zinc-500'
                      }`}
                    >
                      {Math.round(row.responseRate * 100)}%
                    </span>
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">{row.interviewCount}</td>
                  <td className="py-2 text-right tabular-nums">{row.offerCount}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
