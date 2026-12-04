'use client';

import type { BranchTreeNode } from '@job-tracker/core';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';

function NodeRow({
  node,
  depth,
  onSelectApp,
}: {
  node: BranchTreeNode;
  depth: number;
  onSelectApp: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(depth < 2);
  const isLeaf = node.dimension === 'application' && node.application;

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          if (isLeaf && node.application) onSelectApp(node.application.id);
          else setExpanded((v) => !v);
        }}
        style={{ paddingLeft: `${depth * 20 + 12}px` }}
        className="flex w-full items-center justify-between border-b border-zinc-800/70 py-2.5 pr-4 text-left text-sm hover:bg-zinc-800/40"
      >
        <div className="flex items-center gap-2">
          {!isLeaf ? (
            expanded ? (
              <ChevronDown className="h-4 w-4 text-zinc-400" />
            ) : (
              <ChevronRight className="h-4 w-4 text-zinc-400" />
            )
          ) : (
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" />
          )}
          <span className={isLeaf ? 'text-zinc-200' : 'font-medium text-zinc-100'}>
            {node.label}
          </span>
          {isLeaf && node.application && (
            <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-xs text-zinc-400">
              {node.application.source}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs text-zinc-400">
          {isLeaf && node.application ? (
            <span className="rounded-full border border-zinc-700 px-2 py-0.5 text-zinc-200">
              {node.application.currentStatus}
            </span>
          ) : (
            <>
              <span>{node.totalApps} apps</span>
              <span>{node.uniqueCompanies} companies</span>
              <span className="text-emerald-400">{node.responseCount} responses</span>
            </>
          )}
        </div>
      </button>

      {!isLeaf && expanded && (
        <div>
          {node.children.map((child) => (
            <NodeRow
              key={child.id}
              node={child}
              depth={depth + 1}
              onSelectApp={onSelectApp}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function BranchTreeTable({
  nodes,
  onSelectApp,
}: {
  nodes: BranchTreeNode[];
  onSelectApp: (id: string) => void;
}) {
  if (nodes.length === 0) {
    return (
      <div className="p-8 text-center text-sm text-zinc-500">
        No applications yet. Sync Gmail, use the Firefox extension, or paste a JD into Ask Agent.
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/50">
      {nodes.map((node) => (
        <NodeRow key={node.id} node={node} depth={0} onSelectApp={onSelectApp} />
      ))}
    </div>
  );
}
