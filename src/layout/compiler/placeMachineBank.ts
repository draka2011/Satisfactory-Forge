import type { ItemForm } from '../../types/profile';
import type { LayoutPort, PlacedMachine } from '../types';
import { BANNER_HEIGHT_M, BLOCK_GAP_Y_M, LANE_GAP_Y_M, MACHINE_GAP_Y_M } from './constants';
import type { CompileContext } from './context';
import { synthesizeLaneInputs, synthesizeLaneOutputs } from './laneManifolds';
import type { EndpointRef, ExpandedMachinePlan, PlacedNodeAnchor } from './types';

/**
 * Places one machine bank block at (cursorX, cursorY): optional compact-summary banner, every drawn
 * machine instance per lane, and each lane's input/output manifolds or balancer trees.
 * Returns the bank's anchor and the next free cursorY in the stage column.
 */
export function placeMachineBank(
  ctx: CompileContext,
  plan: ExpandedMachinePlan,
  st: number,
  cursorX: number,
  cursorY: number
): { anchor: PlacedNodeAnchor; nextCursorY: number } {
  const { profile, placedMachines, bankBanners, extras } = ctx;
  const n = plan.node;
  const recipe = profile.recipes[n.recipeId];
  const blockStartY = cursorY;
  const machX = cursorX + plan.inputBusDepthX;
  const inputsByItem = new Map<string, EndpointRef[]>();
  const outputsByItem = new Map<string, EndpointRef[]>();

  let laneY = blockStartY;
  if (plan.isSummarized) {
    bankBanners.push({
      id: `banner_${n.id}`,
      sourceNodeId: n.id,
      x: cursorX,
      y: blockStartY,
      widthM: plan.totalWidthX,
      heightM: BANNER_HEIGHT_M,
      repeatCount: plan.totalLogicalLanes,
      totalUnits: plan.totalBuildCount,
      unitsPerLane: plan.renderedLanes[0]?.actualUnitsPerLane ?? plan.totalBuildCount,
      machineName: plan.machineName,
      recipeName: plan.recipeName,
    });
    laneY += BANNER_HEIGHT_M + 1.5;
  }

  plan.renderedLanes.forEach((laneSpec) => {
    const lanePlaced: PlacedMachine[] = [];
    const drawnCount = laneSpec.drawnUnits.length;
    const actualCount = laneSpec.actualUnitsPerLane;
    const repeat = laneSpec.repeatLanes;
    const laneBomScale = (actualCount / Math.max(1, drawnCount)) * repeat;

    // Record exact extra 1:1 physical machine count omitted by compact summarization
    const extraUnitsInLane = actualCount * repeat - drawnCount;
    if (extraUnitsInLane > 0) {
      const prev = extras.machCounts.get(plan.machineId);
      if (prev) prev.count += extraUnitsInLane;
      else {
        extras.machCounts.set(plan.machineId, {
          machineId: plan.machineId,
          name: plan.machineName,
          icon: plan.icon,
          count: extraUnitsInLane,
        });
      }
    }

    // Place physical machine instances in this lane along Y
    let my = laneY;
    for (const unit of laneSpec.drawnUnits) {
      const clock = unit.clock;
      const ports: LayoutPort[] = [];

      recipe.inputs.forEach((inp, idx) => {
        const item = profile.items[inp.itemId];
        const form: ItemForm = item?.form ?? 'solid';
        const fracY = (idx + 1) / (recipe.inputs.length + 1);
        const rate = (inp.amount / recipe.durationSec) * 60 * clock;
        ports.push({
          id: `in-${inp.itemId}`,
          direction: 'in',
          itemId: inp.itemId,
          form,
          x: machX,
          y: my + fracY * plan.widthM,
          ratePerMin: rate,
        });
      });

      recipe.outputs.forEach((out, idx) => {
        const item = profile.items[out.itemId];
        const form: ItemForm = item?.form ?? 'solid';
        const fracY = (idx + 1) / (recipe.outputs.length + 1);
        const rate = (out.amount / recipe.durationSec) * 60 * clock * plan.sloopOutMult;
        ports.push({
          id: `out-${out.itemId}`,
          direction: 'out',
          itemId: out.itemId,
          form,
          x: machX + plan.lengthM,
          y: my + fracY * plan.widthM,
          ratePerMin: rate,
        });
      });

      const pm: PlacedMachine = {
        id: `${n.id}_m${unit.instanceIndex}`,
        sourceNodeId: n.id,
        machineId: plan.machineId,
        machineName: plan.machineName,
        recipeId: n.recipeId,
        recipeName: plan.recipeName,
        icon: plan.icon,
        instanceIndex: unit.instanceIndex,
        instanceTotal: plan.totalBuildCount,
        laneIndex: laneSpec.logicalLaneIndex,
        laneCount: plan.totalLogicalLanes,
        clockSpeed: clock,
        somersloops: plan.somersloops,
        x: machX,
        y: my,
        widthM: plan.lengthM,
        heightM: plan.widthM,
        ports,
        status: plan.status,
        ...(repeat > 1 ? { representedLanes: repeat } : {}),
      };
      placedMachines.push(pm);
      lanePlaced.push(pm);
      my += plan.widthM + MACHINE_GAP_Y_M;
    }

    const laneBottomY = my - MACHINE_GAP_Y_M;
    const lane = {
      recipe,
      plan,
      machX,
      lanePlaced,
      laneBottomY,
      laneBomScale,
      repeat,
      actualCount,
      drawnCount,
    };

    synthesizeLaneInputs(ctx, lane, inputsByItem);
    synthesizeLaneOutputs(ctx, lane, outputsByItem);

    laneY = my - MACHINE_GAP_Y_M + plan.laneGapY;
  });

  const blockEndY = laneY - plan.laneGapY + Math.max(0, plan.laneGapY - LANE_GAP_Y_M);
  return {
    anchor: {
      nodeId: n.id,
      stage: st,
      x1: cursorX,
      y1: blockStartY,
      x2: cursorX + plan.totalWidthX,
      y2: blockEndY,
      inputsByItem,
      outputsByItem,
      genericIn: [],
      genericOut: [],
    },
    nextCursorY: blockEndY + BLOCK_GAP_Y_M,
  };
}
