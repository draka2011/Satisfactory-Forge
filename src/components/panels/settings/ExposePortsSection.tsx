import { ArrowRightLeft } from 'lucide-react';
import type { MachineNode } from '../../../types/graph';
import type { ModProfile } from '../../../types/profile';
import { useFactoryStore } from '../../../store/factoryStore';

export interface ExposePortsSectionProps {
  node: MachineNode;
  profile: ModProfile;
  nodeScopePath: string[];
}

export function ExposePortsSection({
  node: mNode,
  profile,
  nodeScopePath,
}: ExposePortsSectionProps) {
  const exposePortOnCurrentSubGraph = useFactoryStore((s) => s.exposePortOnCurrentSubGraph);

  const recipe = profile.recipes[mNode.recipeId];
  if (!recipe) return null;

  return (
    <div className="pt-2 border-t border-[var(--theme-border)] space-y-1.5 text-[11px]">
      <div className="flex items-center gap-1 font-semibold text-[var(--theme-text-muted)]">
        <ArrowRightLeft className="w-3 h-3" />
        <span>Expose on Parent Outpost</span>
      </div>
      <div className="flex flex-wrap gap-1">
        {recipe.inputs.map((inp) => {
          const it = profile.items[inp.itemId];
          return (
            <button
              key={`exp-in-${inp.itemId}`}
              type="button"
              onClick={() =>
                exposePortOnCurrentSubGraph(
                  'input',
                  mNode.id,
                  inp.itemId,
                  it?.name ?? inp.itemId,
                  `in-${inp.itemId}`,
                  nodeScopePath
                )
              }
              className="rounded border px-2 py-0.5 text-[10px] hover:border-[var(--theme-primary)] cursor-pointer"
              style={{ borderColor: 'var(--theme-border)' }}
            >
              + In: {it?.name ?? inp.itemId}
            </button>
          );
        })}
        {recipe.outputs.map((out) => {
          const it = profile.items[out.itemId];
          return (
            <button
              key={`exp-out-${out.itemId}`}
              type="button"
              onClick={() =>
                exposePortOnCurrentSubGraph(
                  'output',
                  mNode.id,
                  out.itemId,
                  it?.name ?? out.itemId,
                  `out-${out.itemId}`,
                  nodeScopePath
                )
              }
              className="rounded border px-2 py-0.5 text-[10px] hover:border-[var(--theme-primary)] cursor-pointer"
              style={{ borderColor: 'var(--theme-border)' }}
            >
              + Out: {it?.name ?? out.itemId}
            </button>
          );
        })}
      </div>
    </div>
  );
}
