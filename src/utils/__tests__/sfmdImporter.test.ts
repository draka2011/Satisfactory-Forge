import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ModProfile, ModProfileId } from '../../types/profile';
import { solveFactoryGraph } from '../../solver/engine';
import { isSfmdDocument, parseSfmdToFactoryGraph, type SfmdDocument } from '../sfmdImporter';

const PUBLIC_DIR = path.resolve(import.meta.dirname, '../../../public');

function loadProfile(id: ModProfileId): ModProfile {
  return JSON.parse(
    fs.readFileSync(path.join(PUBLIC_DIR, 'profiles', id, 'profile.json'), 'utf-8')
  ) as ModProfile;
}

const SAMPLE_SFMD: SfmdDocument = {
  Version: '1.0',
  Language: 'en-US',
  Solver: 'Full',
  Zoom: 1.3,
  PanX: -60,
  PanY: 176,
  UseBuildingGrid: false,
  BuildingGridX: '100',
  BuildingGridY: '100',
  UseConnectionGrid: false,
  ConnectionGridX: '20',
  ConnectionGridY: '20',
  Path: 'Curves',
  SpaceElevatorMultiplier: '1',
  InputMultiplier: '1',
  PowerMultiplier: '1',
  Data: [
    { Name: 'Limestone', X: -265, Y: 10, Max: '60' },
    { Name: 'Basic Iron Ingot', X: 43, Y: -90, Inputs: { 'Iron Ore': [2], Limestone: [0] } },
    { Name: 'Iron Ore', X: -270, Y: -196, Max: '60' },
    { Name: 'Iron Rod', X: 260, Y: -112, Inputs: { 'Iron Ingot': [1] } },
    { Name: 'AWESOME Sink', X: 496, Y: -140, Inputs: [[ [3, 'Iron Rod'] ]] },
  ],
};

describe('Satisfactory Modeler (.sfmd) Importer', () => {
  it('detects .sfmd documents and distinguishes them from native Forge saves', () => {
    expect(isSfmdDocument(SAMPLE_SFMD)).toBe(true);
    expect(isSfmdDocument({ schemaVersion: 1, profileId: 'vanilla', graph: { nodes: [], edges: [] } })).toBe(
      false
    );
  });

  it('imports sample.sfmd cleanly on Vanilla and solves exact Modeler steady-state (1.5x Basic Iron Ingot -> 5x Iron Rod -> 75/m AWESOME Sink)', async () => {
    const vanilla = loadProfile('vanilla');
    const result = parseSfmdToFactoryGraph(SAMPLE_SFMD, vanilla);

    expect(result.warnings).toEqual([]);
    expect(result.importedNodeCount).toBe(5);
    expect(result.importedEdgeCount).toBe(4);
    expect(result.suggestedConnectionStyle).toBe('curved');

    const solved = await solveFactoryGraph(result.graph, vanilla);
    expect(solved.status).toBe('optimal');

    // Limestone (60/m) caps Basic Iron Ingot (40/m Limestone -> 50/m Ingot) at 1.5x Foundries -> 75/m Ingot!
    // Iron Rod (15/m Ingot -> 15/m Rod) scales to 5.0x Constructors -> 75/m Iron Rod -> 300 AWESOME Sink pts/m!
    const foundry = result.graph.nodes.find((n) => n.kind === 'machine' && n.recipeId.includes('basic'))!;
    const ctor = result.graph.nodes.find((n) => n.kind === 'machine' && n.recipeId.includes('ironrod'))!;
    const sink = result.graph.nodes.find((n) => n.kind === 'sink')!;

    expect(solved.nodes[foundry.id].computedMachineCount).toBeCloseTo(1.5, 4);
    expect(solved.nodes[ctor.id].computedMachineCount).toBeCloseTo(5.0, 4);
    expect(solved.nodes[sink.id].inputRates['iron_rod']).toBeCloseTo(75, 4);
    expect(solved.sinkPointsPerMin).toBeCloseTo(75 * vanilla.items['iron_rod'].sinkPoints, 2);
  });

  it('bilingually maps Vanilla .sfmd saves onto FantisFactory using [Vanilla] aliases', async () => {
    const fantis = loadProfile('fantisfactory');
    const result = parseSfmdToFactoryGraph(SAMPLE_SFMD, fantis);

    expect(result.warnings).toEqual([]);
    expect(result.importedNodeCount).toBe(5);
    expect(result.importedEdgeCount).toBe(4);

    const solved = await solveFactoryGraph(result.graph, fantis);
    expect(solved.status).toBe('optimal');
    const sink = result.graph.nodes.find((n) => n.kind === 'sink')!;
    const totalSinkIn = Object.values(solved.nodes[sink.id].inputRates).reduce((a, b) => a + b, 0);
    expect(totalSinkIn).toBeCloseTo(75, 4);
  });
});
