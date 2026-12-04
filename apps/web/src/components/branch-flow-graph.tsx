'use client';

import dagre from '@dagrejs/dagre';
import type { BranchTreeNode } from '@job-tracker/core';
import {
  Background,
  Controls,
  type Edge,
  type Node,
  ReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useMemo } from 'react';

export function flattenTreeToFlow(tree: BranchTreeNode[]): { nodes: Node[]; edges: Edge[] } {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: 'LR', nodesep: 24, ranksep: 72 });

  const rawNodes: Node[] = [];
  const edges: Edge[] = [];

  function walk(node: BranchTreeNode, parentId: string | null) {
    const isLeaf = node.dimension === 'application';
    const label = isLeaf
      ? `${node.label} (${node.application?.currentStatus ?? 'applied'})`
      : `${node.label}\n${node.totalApps} apps · ${node.uniqueCompanies} cos`;

    g.setNode(node.id, { width: 220, height: 52 });
    rawNodes.push({
      id: node.id,
      position: { x: 0, y: 0 },
      data: { label, applicationId: node.application?.id },
      style: {
        background: isLeaf ? '#18181b' : '#09090b',
        color: '#f4f4f5',
        border: isLeaf ? '1px solid #10b981' : '1px solid #3f3f46',
        borderRadius: 10,
        fontSize: 12,
        padding: 8,
        width: 220,
        whiteSpace: 'pre-line',
      },
    });

    if (parentId) {
      g.setEdge(parentId, node.id);
      edges.push({ id: `${parentId}->${node.id}`, source: parentId, target: node.id });
    }

    for (const child of node.children.slice(0, 15)) {
      walk(child, node.id);
    }
  }

  for (const root of tree.slice(0, 6)) {
    walk(root, null);
  }

  if (rawNodes.length === 0) {
    return { nodes: [], edges: [] };
  }

  dagre.layout(g);
  const nodes = rawNodes.map((n) => {
    const pos = g.node(n.id);
    return { ...n, position: { x: pos.x - 110, y: pos.y - 26 } };
  });

  return { nodes, edges };
}

export function BranchFlowGraph({
  nodes: tree,
  onSelectApp,
}: {
  nodes: BranchTreeNode[];
  onSelectApp: (id: string) => void;
}) {
  const { nodes, edges } = useMemo(() => flattenTreeToFlow(tree), [tree]);

  return (
    <div className="h-[520px] w-full overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        fitView
        onNodeClick={(_, node) => {
          const appId = node.data?.applicationId as string | undefined;
          if (appId) onSelectApp(appId);
        }}
      >
        <Background color="#27272a" gap={20} />
        <Controls />
      </ReactFlow>
    </div>
  );
}
