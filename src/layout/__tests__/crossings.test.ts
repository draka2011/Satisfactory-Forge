import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FactoryGraph } from '../../types/graph';
import type { ItemForm, ModProfile, ModProfileId } from '../../types/profile';
import { solveFactoryGraph } from '../../solver/engine';
import { compileFactoryLayout } from '../compiler';
import { countConduitCrossings } from '../compiler/crossings';
import type { RoutedConduit } from '../types';

const PUBLIC_DIR = path.resolve(import.meta.dirname, '../../../public');

function loadProfile(id: ModProfileId): ModProfile {
  return JSON.parse(
    fs.readFileSync(path.join(PUBLIC_DIR, 'profiles', id, 'profile.json'), 'utf-8')
  ) as ModProfile;
}

function makeConduit(
  id: string,
  points: Array<{ x: number; y: number }>,
  form: ItemForm = 'solid'
): RoutedConduit {
  return {
    id,
    itemId: form === 'solid' ? 'iron_ingot' : 'water',
    itemName: form === 'solid' ? 'Iron Ingot' : 'Water',
    form,
    ratePerMin: 60,
    tierId: form === 'solid' ? 'belt_mk1' : 'pipe_mk1',
    tierName: form === 'solid' ? 'Belt Mk.1' : 'Pipe Mk.1',
    tierIndex: 0,
    tierCapacityPerMin: form === 'solid' ? 60 : 300,
    exceedsMaxTier: false,
    isLoopback: false,
    points,
    lengthM: 10,
  };
}

describe('D11: Belt & Conduit Crossings Measurement', () => {
  it('returns 0 crossings for parallel non-intersecting belts', () => {
    const conduits = [
      makeConduit('b1', [{ x: 0, y: 0 }, { x: 20, y: 0 }]),
      makeConduit('b2', [{ x: 0, y: 4 }, { x: 20, y: 4 }]),
      makeConduit('b3', [{ x: 0, y: 8 }, { x: 20, y: 8 }]),
    ];
    expect(countConduitCrossings(conduits)).toEqual({
      beltCrossings: 0,
      conduitCrossings: 0,
    });
  });

  it('returns 0 crossings for shared endpoints, T-junctions at endpoints, and collinear overlaps', () => {
    const conduits = [
      // Main horizontal line
      makeConduit('b1', [{ x: 0, y: 10 }, { x: 20, y: 10 }]),
      // Vertical belt meeting b1 at interior T-junction (endpoint at (10, 10))
      makeConduit('b2', [{ x: 10, y: 0 }, { x: 10, y: 10 }]),
      // Belt sharing endpoint at (20, 10)
      makeConduit('b3', [{ x: 20, y: 10 }, { x: 20, y: 30 }]),
      // Collinear overlapping horizontal segment along y = 10
      makeConduit('b4', [{ x: 5, y: 10 }, { x: 25, y: 10 }]),
      // Degenerate zero-length segment on b1
      makeConduit('b5', [{ x: 10, y: 10 }, { x: 10, y: 10 }]),
    ];
    expect(countConduitCrossings(conduits)).toEqual({
      beltCrossings: 0,
      conduitCrossings: 0,
    });
  });

  it('counts 1 beltCrossing and 1 conduitCrossing for an orthogonal solid belt cross', () => {
    const conduits = [
      makeConduit('h1', [{ x: 0, y: 10 }, { x: 20, y: 10 }], 'solid'),
      makeConduit('v1', [{ x: 10, y: 0 }, { x: 10, y: 20 }], 'solid'),
    ];
    expect(countConduitCrossings(conduits)).toEqual({
      beltCrossings: 1,
      conduitCrossings: 1,
    });
  });

  it('counts 0 beltCrossings and 1 conduitCrossing for a Pipe x Pipe cross', () => {
    const conduits = [
      makeConduit('p1', [{ x: 0, y: 10 }, { x: 20, y: 10 }], 'fluid'),
      makeConduit('p2', [{ x: 10, y: 0 }, { x: 10, y: 20 }], 'gas'),
    ];
    expect(countConduitCrossings(conduits)).toEqual({
      beltCrossings: 0,
      conduitCrossings: 1,
    });
  });

  it('counts 1 beltCrossing and 1 conduitCrossing for a Belt x Pipe cross', () => {
    const conduits = [
      makeConduit('b1', [{ x: 0, y: 10 }, { x: 20, y: 10 }], 'solid'),
      makeConduit('p1', [{ x: 10, y: 0 }, { x: 10, y: 20 }], 'fluid'),
    ];
    expect(countConduitCrossings(conduits)).toEqual({
      beltCrossings: 1,
      conduitCrossings: 1,
    });
  });

  it('counts multiple grid crossings accurately (2 horizontal x 3 vertical = 6)', () => {
    const conduits = [
      makeConduit('h1', [{ x: 0, y: 10 }, { x: 40, y: 10 }], 'solid'),
      makeConduit('h2', [{ x: 0, y: 20 }, { x: 40, y: 20 }], 'fluid'),
      makeConduit('v1', [{ x: 10, y: 0 }, { x: 10, y: 30 }], 'solid'),
      makeConduit('v2', [{ x: 20, y: 0 }, { x: 20, y: 30 }], 'fluid'),
      makeConduit('v3', [{ x: 30, y: 0 }, { x: 30, y: 30 }], 'fluid'),
    ];
    // Total = 2 * 3 = 6 crossings:
    // h1 (solid) crosses v1, v2, v3 -> 3 belt crossings
    // h2 (fluid) crosses v1 (solid) -> 1 belt crossing; crosses v2, v3 (fluid) -> 2 pipe-only crossings
    expect(countConduitCrossings(conduits)).toEqual({
      beltCrossings: 4,
      conduitCrossings: 6,
    });
  });

  it('handles diagonal non-collinear crossings and ignores self-crossing within the same conduit', () => {
    const conduits = [
      makeConduit('d1', [{ x: 0, y: 0 }, { x: 10, y: 10 }], 'solid'),
      makeConduit('d2', [{ x: 0, y: 10 }, { x: 10, y: 0 }], 'solid'),
      // Self-crossing figure-8 on a single conduit must not be counted
      makeConduit(
        'self_loop',
        [
          { x: 100, y: 0 },
          { x: 120, y: 20 },
          { x: 120, y: 0 },
          { x: 100, y: 20 },
        ],
        'solid'
      ),
    ];
    expect(countConduitCrossings(conduits)).toEqual({
      beltCrossings: 1,
      conduitCrossings: 1,
    });
  });

  it('populates finite non-negative bom.beltCrossings <= bom.conduitCrossings on real compiled layouts', async () => {
    const vanilla = loadProfile('vanilla');

    // Empty graph -> 0 crossings
    const emptyLayout = compileFactoryLayout(
      { nodes: [], edges: [] },
      vanilla,
      null,
      'belt_mk3',
      'pipe_mk1'
    );
    expect(emptyLayout.bom.beltCrossings).toBe(0);
    expect(emptyLayout.bom.conduitCrossings).toBe(0);

    // Multi-stage Reinforced Iron Plate factory
    const findItem = (name: string) =>
      Object.values(vanilla.items).find((i) => i.name.toLowerCase() === name.toLowerCase())!;
    const findRecipe = (name: string) =>
      Object.values(vanilla.recipes).find((r) => r.name.toLowerCase() === name.toLowerCase())!;

    const ironOre = findItem('Iron Ore');
    const ironIngot = findItem('Iron Ingot');
    const ironPlate = findItem('Iron Plate');
    const ironRod = findItem('Iron Rod');
    const screws = findItem('Screws');
    const rip = findItem('Reinforced Iron Plate');

    const graph: FactoryGraph = {
      nodes: [
        { id: 'src_ore', kind: 'source', position: { x: 0, y: 100 }, itemId: ironOre.id, ratePerMin: 360 },
        {
          id: 'smelt',
          kind: 'machine',
          position: { x: 200, y: 100 },
          recipeId: findRecipe('Iron Ingot').id,
          machineCount: 12,
          overclock: 1,
          somersloops: 0,
        },
        {
          id: 'plate',
          kind: 'machine',
          position: { x: 450, y: 0 },
          recipeId: findRecipe('Iron Plate').id,
          machineCount: 6,
          overclock: 1,
          somersloops: 0,
        },
        {
          id: 'rod',
          kind: 'machine',
          position: { x: 450, y: 200 },
          recipeId: findRecipe('Iron Rod').id,
          machineCount: 6,
          overclock: 1,
          somersloops: 0,
        },
        {
          id: 'screw',
          kind: 'machine',
          position: { x: 700, y: 200 },
          recipeId: findRecipe('Screws').id,
          machineCount: 9,
          overclock: 1,
          somersloops: 0,
        },
        {
          id: 'rip',
          kind: 'machine',
          position: { x: 950, y: 100 },
          recipeId: findRecipe('Reinforced Iron Plate').id,
          machineCount: 4.5,
          overclock: 1,
          somersloops: 0,
        },
        { id: 'sink_rip', kind: 'sink', position: { x: 1200, y: 100 }, itemId: rip.id },
      ],
      edges: [
        { id: 'e1', source: 'src_ore', target: 'smelt', itemId: ironOre.id },
        { id: 'e2', source: 'smelt', target: 'plate', itemId: ironIngot.id },
        { id: 'e3', source: 'smelt', target: 'rod', itemId: ironIngot.id },
        { id: 'e4', source: 'rod', target: 'screw', itemId: ironRod.id },
        { id: 'e5', source: 'plate', target: 'rip', itemId: ironPlate.id },
        { id: 'e6', source: 'screw', target: 'rip', itemId: screws.id },
        { id: 'e7', source: 'rip', target: 'sink_rip', itemId: rip.id },
      ],
    };

    const solved = await solveFactoryGraph(graph, vanilla, { selectedBeltTierId: 'belt_mk3' });
    const layout = compileFactoryLayout(graph, vanilla, solved, 'belt_mk3', 'pipe_mk2');

    expect(Number.isFinite(layout.bom.beltCrossings)).toBe(true);
    expect(Number.isFinite(layout.bom.conduitCrossings)).toBe(true);
    expect(layout.bom.beltCrossings).toBeGreaterThanOrEqual(0);
    expect(layout.bom.conduitCrossings).toBeGreaterThanOrEqual(0);
    expect(layout.bom.beltCrossings).toBeLessThanOrEqual(layout.bom.conduitCrossings);
  });
});
