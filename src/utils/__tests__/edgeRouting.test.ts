import { describe, expect, it } from 'vitest';
import { computeObstacleAvoidingPath, type ObstacleRect } from '../edgeRouting';

describe('Auto-Avoidance Edge Router', () => {
  it('routes cleanly around an intermediate blocking building between source and target', () => {
    const obstacles: ObstacleRect[] = [
      { id: 'src', x: 0, y: 100, width: 200, height: 100 },
      { id: 'mid_blocker', x: 300, y: 90, width: 240, height: 120 },
      { id: 'tgt', x: 650, y: 100, width: 200, height: 100 },
    ];

    const [path, labelX, labelY] = computeObstacleAvoidingPath({
      sourceX: 200,
      sourceY: 150,
      targetX: 650,
      targetY: 150,
      sourceId: 'src',
      targetId: 'tgt',
      obstacles,
    });

    expect(path.startsWith('M 200.0 150.0')).toBe(true);
    expect(path.endsWith('L 650.0 150.0')).toBe(true);
    // Label must lie outside mid_blocker's y-range [90, 210] (routed clearly above or below!)
    expect(labelY < 90 || labelY > 210).toBe(true);
    expect(labelX).toBeGreaterThan(200);
    expect(labelX).toBeLessThan(650);
  });

  it('routes loopback edges above or below the machine row without slashing through nodes', () => {
    const obstacles: ObstacleRect[] = [
      { id: 'm1', x: 100, y: 100, width: 240, height: 140 },
      { id: 'm2', x: 440, y: 100, width: 240, height: 140 },
    ];

    // Loopback from right side of m2 (680, 170) back to left side of m1 (100, 170)
    const [path, _labelX, labelY] = computeObstacleAvoidingPath({
      sourceX: 680,
      sourceY: 170,
      targetX: 100,
      targetY: 170,
      sourceId: 'm2',
      targetId: 'm1',
      obstacles,
    });

    expect(path.startsWith('M 680.0 170.0')).toBe(true);
    expect(path.endsWith('L 100.0 170.0')).toBe(true);
    // Must clear both m1 & m2 vertically (above y=100 or below y=240)
    expect(labelY < 100 || labelY > 240).toBe(true);
  });
});
