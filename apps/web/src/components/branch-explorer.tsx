'use client';

import type { BranchDimension, BranchTreeNode } from '@job-tracker/core';
import { useState } from 'react';
import { BranchFlowGraph } from './branch-flow-graph';
import { BranchSankeyGraph } from './branch-sankey-graph';
import { BranchTreeTable } from './branch-tree-table';

const PRESETS: Array<{ label: string; dims: BranchDimension[] }> = [
  { label: 'Source → Role → Status', dims: ['source', 'roleCategory', 'currentStatus'] },
  { label: 'Month → Role → Company', dims: ['appliedMonth', 'roleCategory', 'company'] },
  { label: 'Month → Source → Company', dims: ['appliedMonth', 'source', 'company'] },
  { label: 'Company → Role → Month', dims: ['company', 'roleCategory', 'appliedMonth'] },
];

export function BranchExplorer({
  tree,
  activeDims,
  onChangeDims,
  onSelectApp,
  defaultView = 'tree',
}: {
  tree: BranchTreeNode[];
  activeDims: BranchDimension[];
  onChangeDims: (dims: BranchDimension[]) => void;
  onSelectApp: (id: string) => void;
  defaultView?: 'sankey' | 'tree' | 'graph';
}) {
  const [viewMode, setViewMode] = useState<'sankey' | 'tree' | 'graph'>(defaultView);
  const activeKey = activeDims.join(',');

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-zinc-200">Branch Hierarchy:</span>
          {PRESETS.map((preset) => {
            const selected = preset.dims.join(',') === activeKey;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => onChangeDims(preset.dims)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                  selected
                    ? 'bg-emerald-500 text-zinc-950'
                    : 'border border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <div className="flex rounded-lg border border-zinc-800 bg-zinc-900 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setViewMode('sankey')}
            className={`rounded-md px-3 py-1 ${
              viewMode === 'sankey' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400'
            }`}
          >
            Sankey
          </button>
          <button
            type="button"
            onClick={() => setViewMode('tree')}
            className={`rounded-md px-3 py-1 ${
              viewMode === 'tree' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400'
            }`}
          >
            Branch Tree
          </button>
          <button
            type="button"
            onClick={() => setViewMode('graph')}
            className={`rounded-md px-3 py-1 ${
              viewMode === 'graph' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400'
            }`}
          >
            Visual Graph
          </button>
        </div>
      </div>

      {viewMode === 'sankey' ? (
        <BranchSankeyGraph nodes={tree} />
      ) : viewMode === 'tree' ? (
        <BranchTreeTable nodes={tree} onSelectApp={onSelectApp} />
      ) : (
        <BranchFlowGraph nodes={tree} onSelectApp={onSelectApp} />
      )}
    </section>
  );
}
