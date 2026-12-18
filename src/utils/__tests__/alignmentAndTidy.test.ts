import { describe, expect, it } from 'vitest';
import type { FactoryGraph } from '../../types/graph';
import { useFactoryStore } from '../../store/factoryStore';
import { alignNodesInScope, computeAlignmentGuides, selectNodesInRect } from '../alignment';
import { tidyLayoutGraph } from '../layout';

describe('Coarse Building Grid, Alignment Guides & Arrangement-Preserving Tidy Layout', () => {
  it('1. Detects full-canvas alignment guides across long distances (2400px apart) and magnetically snaps in free-drag mode', () => {
    const farLeft = { id: 'm_left', x: 0, y: 300, width: 250, height: 140 };
    const farBottom = { id: 'm_bot', x: 2400, y: 1200, width: 250, height: 140 };

    // Grid-snapped drag: exact horizontal match 2400px away + vertical match 900px away
    const resGrid = computeAlignmentGuides(
      { id: 'dragged', x: 2400, y: 300, width: 250, height: 140 },
      [farLeft, farBottom],
      { magneticSnap: false, threshold: 4 }
    );
    expect(resGrid.guides).toHaveLength(2);
    const hGuide = resGrid.guides.find((g) => g.orientation === 'horizontal')!;
    expect(hGuide.coord).toBe(300);
    expect(hGuide.matchedNodeIds).toEqual(['m_left']);
    expect(hGuide.spanStart).toBe(0);
    expect(hGuide.spanEnd).toBe(2650);

    const vGuide = resGrid.guides.find((g) => g.orientation === 'vertical')!;
    expect(vGuide.coord).toBe(2400);
    expect(vGuide.matchedNodeIds).toEqual(['m_bot']);

    // Free-drag magnetic snap pulls slightly off-axis drag cleanly onto aligned coordinates
    const resMag = computeAlignmentGuides(
      { id: 'dragged', x: 2407, y: 292, width: 250, height: 140 },
      [farLeft, farBottom],
      { magneticSnap: true, threshold: 12 }
    );
    expect(resMag.snappedX).toBe(2400);
    expect(resMag.snappedY).toBe(300);
    expect(resMag.guides).toHaveLength(2);
  });

  it('2. tidyLayoutGraph preserves Right-to-Left and Top-to-Bottom user arrangements instead of rebuilding LR', () => {
    // User deliberately arranged this factory Right-to-Left (Source on right -> Machine in middle -> Sink on left)
    const rtlGraph: FactoryGraph = {
      nodes: [
        { id: 'src', kind: 'source', position: { x: 912, y: 215 }, itemId: 'iron_ore', ratePerMin: 60 },
        { id: 'm1', kind: 'machine', position: { x: 488, y: 192 }, recipeId: 'iron_ingot', machineCount: 2, overclock: 1, somersloops: 0 },
        { id: 'sink', kind: 'sink', position: { x: 118, y: 208 }, itemId: 'iron_ingot' },
      ],
      edges: [
        { id: 'e1', source: 'src', target: 'm1', itemId: 'iron_ore' },
        { id: 'e2', source: 'm1', target: 'sink', itemId: 'iron_ingot' },
      ],
    };

    const tidiedRtl = tidyLayoutGraph(rtlGraph, { gridSize: 100 });
    const tSrc = tidiedRtl.nodes.find((n) => n.id === 'src')!;
    const tM1 = tidiedRtl.nodes.find((n) => n.id === 'm1')!;
    const tSink = tidiedRtl.nodes.find((n) => n.id === 'sink')!;

    // Right-to-Left order is preserved 100%!
    expect(tSrc.position.x).toBeGreaterThan(tM1.position.x);
    expect(tM1.position.x).toBeGreaterThan(tSink.position.x);
    // All 3 crooked boxes snapped onto one laser-straight row on the 100px grid!
    expect(tSrc.position.y).toBe(200);
    expect(tM1.position.y).toBe(200);
    expect(tSink.position.y).toBe(200);
    expect(tSrc.position.x % 100).toBe(0);
    expect(tM1.position.x % 100).toBe(0);
    expect(tSink.position.x % 100).toBe(0);

    // User arranged another factory Top-to-Bottom
    const ttbGraph: FactoryGraph = {
      nodes: [
        { id: 'top_src', kind: 'source', position: { x: 412, y: 88 }, itemId: 'iron_ore', ratePerMin: 60 },
        { id: 'mid_m', kind: 'machine', position: { x: 386, y: 312 }, recipeId: 'iron_ingot', machineCount: 2, overclock: 1, somersloops: 0 },
        { id: 'bot_sink', kind: 'sink', position: { x: 422, y: 605 }, itemId: 'iron_ingot' },
      ],
      edges: [
        { id: 'e1', source: 'top_src', target: 'mid_m', itemId: 'iron_ore' },
        { id: 'e2', source: 'mid_m', target: 'bot_sink', itemId: 'iron_ingot' },
      ],
    };

    const tidiedTtb = tidyLayoutGraph(ttbGraph, { gridSize: 100 });
    const nTop = tidiedTtb.nodes.find((n) => n.id === 'top_src')!;
    const nMid = tidiedTtb.nodes.find((n) => n.id === 'mid_m')!;
    const nBot = tidiedTtb.nodes.find((n) => n.id === 'bot_sink')!;

    // Top-to-Bottom order preserved AND aligned into a single crisp column (x = 400)!
    expect(nTop.position.x).toBe(400);
    expect(nMid.position.x).toBe(400);
    expect(nBot.position.x).toBe(400);
    expect(nTop.position.y).toBeLessThan(nMid.position.y);
    expect(nMid.position.y).toBeLessThan(nBot.position.y);
  });

  it('3. tidyLayoutGraph gently separates overlapping boxes and respects selection-only scoping', () => {
    const graph: FactoryGraph = {
      nodes: [
        { id: 'm1', kind: 'machine', position: { x: 205, y: 100 }, recipeId: 'r1', machineCount: 1, overclock: 1, somersloops: 0 },
        { id: 'm2', kind: 'machine', position: { x: 215, y: 165 }, recipeId: 'r1', machineCount: 1, overclock: 1, somersloops: 0 },
        { id: 'untouched', kind: 'machine', position: { x: 1137, y: 743 }, recipeId: 'r1', machineCount: 1, overclock: 1, somersloops: 0 },
      ],
      edges: [],
    };

    // Tidy only ['m1', 'm2']
    const res = tidyLayoutGraph(graph, { gridSize: 100, targetNodeIds: ['m1', 'm2'] });
    const m1 = res.nodes.find((n) => n.id === 'm1')!;
    const m2 = res.nodes.find((n) => n.id === 'm2')!;
    const untouched = res.nodes.find((n) => n.id === 'untouched')!;

    // Same column, top-to-bottom preserved, separated enough that 140px cards do NOT overlap
    expect(m1.position.x).toBe(200);
    expect(m2.position.x).toBe(200);
    expect(m2.position.y - m1.position.y).toBeGreaterThanOrEqual(200);
    // Unselected node did not move by a single pixel!
    expect(untouched.position).toEqual({ x: 1137, y: 743 });
  });

  it('4. 1-click Align & Distribute helpers and coarse CanvasSettings defaults work cleanly', () => {
    const scope: FactoryGraph = {
      nodes: [
        { id: 'a', kind: 'machine', position: { x: 0, y: 100 }, recipeId: 'r1', machineCount: 1, overclock: 1, somersloops: 0 },
        { id: 'b', kind: 'machine', position: { x: 350, y: 240 }, recipeId: 'r1', machineCount: 1, overclock: 1, somersloops: 0 },
        { id: 'c', kind: 'machine', position: { x: 1200, y: 410 }, recipeId: 'r1', machineCount: 1, overclock: 1, somersloops: 0 },
      ],
      edges: [],
    };

    const alignedTop = alignNodesInScope(scope, ['a', 'b', 'c'], 'top', 100, true);
    expect(alignedTop.nodes.map((n) => n.position.y)).toEqual([100, 100, 100]);

    const distH = alignNodesInScope(alignedTop, ['a', 'b', 'c'], 'distributeH', 100, true);
    expect(distH.nodes.map((n) => n.position.x)).toEqual([0, 600, 1200]);

    // Store defaults use coarse 100px grid, crisp grid lines, and allow up to 320px
    const store = useFactoryStore.getState();
    expect(store.canvasSettings.gridSize).toBe(100);
    expect(store.canvasSettings.gridStyle).toBe('lines');
    expect(store.canvasSettings.showAlignmentGuides).toBe(true);

    store.updateCanvasSettings({ gridSize: 240 });
    expect(useFactoryStore.getState().canvasSettings.gridSize).toBe(240);
    store.updateCanvasSettings({ gridSize: 100 });
  });

  it('5. selectNodesInRect supports right-click drag marquee partial intersection in any drag direction', () => {
    const nodes: FactoryGraph['nodes'] = [
      { id: 'n1', kind: 'machine', position: { x: 0, y: 0 }, recipeId: 'r1', machineCount: 1, overclock: 1, somersloops: 0 },
      { id: 'n2', kind: 'machine', position: { x: 400, y: 200 }, recipeId: 'r1', machineCount: 1, overclock: 1, somersloops: 0 },
      { id: 'n3', kind: 'machine', position: { x: 1000, y: 1000 }, recipeId: 'r1', machineCount: 1, overclock: 1, somersloops: 0 },
    ];

    // Dragged bottom-right to top-left (inverted coordinates), clipping n1 and n2 but missing n3
    const hits = selectNodesInRect(nodes, { x1: 450, y1: 250, x2: 200, y2: 100 });
    expect(hits).toEqual(['n1', 'n2']);
  });
});
