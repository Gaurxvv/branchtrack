'use client';

import type { BranchDimension, BranchTreeNode } from '@job-tracker/core';
import {
  sankey,
  sankeyLeft,
  sankeyLinkHorizontal,
  type SankeyGraph,
  type SankeyLink,
  type SankeyNode,
} from 'd3-sankey';
import { useMemo, useState } from 'react';

interface RawSankeyNode {
  id: string;
  label: string;
  dimension: BranchDimension;
  depth: number;
  count: number;
  pct: number;
  color: string;
}

interface RawSankeyLink {
  source: string;
  target: string;
  value: number;
}

export type LaidOutSankeyNode = SankeyNode<RawSankeyNode, RawSankeyLink>;
export type LaidOutSankeyLink = SankeyLink<RawSankeyNode, RawSankeyLink>;

export interface BuiltSankeyGraph {
  columns: Array<{ depth: number; label: string; x: number }>;
  nodes: LaidOutSankeyNode[];
  links: LaidOutSankeyLink[];
  totalApps: number;
}

const DIMENSION_LABELS: Record<BranchDimension, string> = {
  appliedMonth: 'Month',
  roleCategory: 'Role Category',
  source: 'Source',
  company: 'Company',
  currentStatus: 'Outcome / Stage',
};

const PALETTE = [
  '#34d399', // emerald
  '#38bdf8', // sky
  '#a78bfa', // violet
  '#fb7185', // rose
  '#fbbf24', // amber
  '#2dd4bf', // teal
  '#818cf8', // indigo
  '#f472b6', // pink
];

const STATUS_COLORS: Record<string, string> = {
  offer: '#10b981',
  interview: '#38bdf8',
  assignment: '#818cf8',
  screening: '#a78bfa',
  applied: '#60a5fa',
  rejected: '#f43f5e',
  ghosted: '#71717a',
  withdrawn: '#f59e0b',
};

function pickColor(label: string, index: number): string {
  const normalized = label.toLowerCase();
  if (STATUS_COLORS[normalized]) return STATUS_COLORS[normalized];
  return PALETTE[index % PALETTE.length];
}

function formatLabel(value: string): string {
  return value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Converts a hierarchical BranchTree into a multi-column Sankey layout.
 * Leaf `application` nodes are excluded so flows aggregate cleanly across dimensions.
 */
export function buildSankeyGraph(
  tree: BranchTreeNode[],
  width = 960,
  height = 460
): BuiltSankeyGraph {
  const totalApps = tree.reduce((sum, n) => sum + n.totalApps, 0);
  if (totalApps === 0) {
    return { columns: [], nodes: [], links: [], totalApps: 0 };
  }

  const nodeMap = new Map<string, Omit<RawSankeyNode, 'color'>>();
  const linkMap = new Map<string, RawSankeyLink>();
  const colDimMap = new Map<number, BranchDimension>();

  function walk(node: BranchTreeNode, depth: number, parentKey: string | null) {
    if (node.dimension === 'application') return;

    colDimMap.set(depth, node.dimension);
    const key = `${depth}:${node.label}`;
    const existing = nodeMap.get(key);
    if (existing) {
      existing.count += node.totalApps;
    } else {
      nodeMap.set(key, {
        id: key,
        label: node.label,
        dimension: node.dimension,
        depth,
        count: node.totalApps,
        pct: Math.round((node.totalApps / totalApps) * 100),
      });
    }

    if (parentKey) {
      const linkKey = `${parentKey}->${key}`;
      const existingLink = linkMap.get(linkKey);
      if (existingLink) {
        existingLink.value += node.totalApps;
      } else {
        linkMap.set(linkKey, {
          source: parentKey,
          target: key,
          value: node.totalApps,
        });
      }
    }

    for (const child of node.children) {
      walk(child, depth + 1, key);
    }
  }

  for (const root of tree) {
    walk(root, 0, null);
  }

  const rawNodes: RawSankeyNode[] = Array.from(nodeMap.values()).map((n, idx) => ({
    ...n,
    pct: Math.round((n.count / totalApps) * 100),
    color: pickColor(n.label, idx),
  }));
  const rawLinks = Array.from(linkMap.values());

  if (rawNodes.length === 0 || rawLinks.length === 0) {
    return { columns: [], nodes: [], links: [], totalApps };
  }

  const layout = sankey<RawSankeyNode, RawSankeyLink>()
    .nodeId((d) => d.id)
    .nodeAlign(sankeyLeft)
    .nodeWidth(14)
    .nodePadding(22)
    .extent([
      [20, 48],
      [width - 150, height - 24],
    ]);

  const graph: SankeyGraph<RawSankeyNode, RawSankeyLink> = layout({
    nodes: rawNodes.map((n) => ({ ...n })),
    links: rawLinks.map((l) => ({ ...l })),
  });

  const colXMap = new Map<number, number>();
  for (const n of graph.nodes) {
    if (typeof n.x0 === 'number' && !colXMap.has(n.depth)) {
      colXMap.set(n.depth, n.x0);
    }
  }

  const columns = Array.from(colDimMap.entries())
    .sort(([a], [b]) => a - b)
    .map(([depth, dim]) => ({
      depth,
      label: DIMENSION_LABELS[dim] ?? dim,
      x: colXMap.get(depth) ?? 20,
    }));

  return {
    columns,
    nodes: graph.nodes,
    links: graph.links,
    totalApps,
  };
}

export function BranchSankeyGraph({ nodes: tree }: { nodes: BranchTreeNode[] }) {
  const width = 960;
  const height = 460;
  const graph = useMemo(() => buildSankeyGraph(tree, width, height), [tree]);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredLinkKey, setHoveredLinkKey] = useState<string | null>(null);

  const linkPath = useMemo(() => sankeyLinkHorizontal<RawSankeyNode, RawSankeyLink>(), []);

  if (graph.nodes.length === 0 || graph.links.length === 0) {
    return (
      <div className="flex h-[320px] items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950 text-sm text-zinc-400">
        Add at least a few applications across 2+ stages to view the Sankey funnel.
      </div>
    );
  }

  const hoveredLink = hoveredLinkKey
    ? graph.links.find((l) => {
        const s = l.source as LaidOutSankeyNode;
        const t = l.target as LaidOutSankeyNode;
        return `${s.id}->${t.id}` === hoveredLinkKey;
      })
    : null;

  const hoveredNode = hoveredNodeId
    ? graph.nodes.find((n) => n.id === hoveredNodeId)
    : null;

  return (
    <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
        <span>
          Total flow: <strong className="text-zinc-100">{graph.totalApps}</strong> applications
        </span>
        <span className="min-h-[1rem] text-zinc-300">
          {hoveredLink && (
            <>
              {formatLabel((hoveredLink.source as LaidOutSankeyNode).label)} →{' '}
              {formatLabel((hoveredLink.target as LaidOutSankeyNode).label)}:{' '}
              <strong className="text-emerald-400">{hoveredLink.value}</strong> (
              {Math.round((hoveredLink.value / graph.totalApps) * 100)}%)
            </>
          )}
          {!hoveredLink && hoveredNode && (
            <>
              {formatLabel(hoveredNode.label)}:{' '}
              <strong className="text-emerald-400">{hoveredNode.count}</strong> ({hoveredNode.pct}%)
            </>
          )}
          {!hoveredLink && !hoveredNode && 'Hover any bar or ribbon to inspect flow'}
        </span>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto min-w-[720px] w-full select-none"
          role="img"
          aria-label="Application journey Sankey diagram"
        >
          {/* Stage column headers */}
          {graph.columns.map((col) => (
            <text
              key={col.depth}
              x={col.x}
              y={22}
              className="fill-zinc-400 text-[11px] font-medium uppercase tracking-wider"
            >
              {col.label}
            </text>
          ))}

          {/* Flow ribbons */}
          <g fill="none">
            {graph.links.map((link) => {
              const source = link.source as LaidOutSankeyNode;
              const target = link.target as LaidOutSankeyNode;
              const key = `${source.id}->${target.id}`;
              const d = linkPath(link) ?? '';

              const isHighlighted =
                hoveredLinkKey === key ||
                (hoveredNodeId !== null &&
                  (source.id === hoveredNodeId || target.id === hoveredNodeId));
              const isDimmed =
                (hoveredLinkKey !== null || hoveredNodeId !== null) && !isHighlighted;

              return (
                <path
                  key={key}
                  d={d}
                  stroke={source.color}
                  strokeWidth={Math.max(1.5, link.width ?? 1)}
                  strokeOpacity={isDimmed ? 0.08 : isHighlighted ? 0.55 : 0.25}
                  className="transition-opacity duration-150"
                  onMouseEnter={() => setHoveredLinkKey(key)}
                  onMouseLeave={() => setHoveredLinkKey(null)}
                />
              );
            })}
          </g>

          {/* Stage bars & labels */}
          <g>
            {graph.nodes.map((node) => {
              const x0 = node.x0 ?? 0;
              const x1 = node.x1 ?? x0 + 14;
              const y0 = node.y0 ?? 0;
              const y1 = node.y1 ?? y0 + 10;
              const barHeight = Math.max(4, y1 - y0);

              const isHighlighted = hoveredNodeId === node.id;
              const isDimmed = hoveredNodeId !== null && !isHighlighted;

              return (
                <g
                  key={node.id}
                  className="cursor-pointer transition-opacity duration-150"
                  opacity={isDimmed ? 0.45 : 1}
                  onMouseEnter={() => setHoveredNodeId(node.id)}
                  onMouseLeave={() => setHoveredNodeId(null)}
                >
                  <rect
                    x={x0}
                    y={y0}
                    width={x1 - x0}
                    height={barHeight}
                    rx={4}
                    fill={node.color}
                  />
                  <text
                    x={x1 + 8}
                    y={y0 + Math.min(barHeight / 2, 14) - 2}
                    className="fill-zinc-100 text-[11px] font-medium"
                    dominantBaseline="central"
                  >
                    {formatLabel(node.label)}
                  </text>
                  <text
                    x={x1 + 8}
                    y={y0 + Math.min(barHeight / 2, 14) + 12}
                    className="fill-zinc-400 text-[10px]"
                    dominantBaseline="central"
                  >
                    {node.pct}% · {node.count}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>
    </div>
  );
}
