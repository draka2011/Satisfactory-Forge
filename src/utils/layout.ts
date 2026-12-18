import dagre from '@dagrejs/dagre';
import type { FactoryGraph } from '../types/graph';

/**
 * Runs left-to-right Dagre auto-layout on a FactoryGraph scope,
 * preserving NoteNodes cleanly below/beside the main flow.
 */
export function autoLayoutGraph(graph: FactoryGraph): FactoryGraph {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', nodesep: 65, ranksep: 135, marginx: 30, marginy: 30 });
  g.setDefaultEdgeLabel(() => ({}));

  for (const n of graph.nodes) {
    if (n.kind === 'note') continue;
    const width =
      n.kind === 'machine'
        ? 265
        : n.kind === 'subgraph'
          ? 270
          : n.kind === 'source' || n.kind === 'sink'
            ? 190
            : 165;
    const height =
      n.kind === 'machine' ? 155 : n.kind === 'subgraph' ? 160 : 76;
    g.setNode(n.id, { width, height });
  }

  for (const e of graph.edges) {
    if (g.hasNode(e.source) && g.hasNode(e.target)) {
      g.setEdge(e.source, e.target);
    }
  }

  dagre.layout(g);

  return {
    ...graph,
    nodes: graph.nodes.map((n) => {
      if (n.kind === 'note') return n;
      const pos = g.node(n.id);
      if (!pos) return n;
      return {
        ...n,
        position: {
          x: Math.round(pos.x - pos.width / 2),
          y: Math.round(pos.y - pos.height / 2),
        },
      };
    }),
  };
}
