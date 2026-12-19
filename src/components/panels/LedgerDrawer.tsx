import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  ArrowRightLeft,
  Copy,
  Cpu,
  Flame,
  Layers,
  LayoutGrid,
  Lock,
  Package,
  PanelRightClose,
  Scale,
  ShieldAlert,
  Sliders,
  Sparkles,
  Target,
  Trash2,
  Unlock,
  X,
  Zap,
} from 'lucide-react';
import {
  getNodePurityMultiplier,
  PURITY_MULTIPLIER,
  type MachineNode,
  type NoteNode,
  type RateSplitterNode,
  type ResourceNodePurity,
  type SinkNode,
  type SourceNode,
  type SubGraphNode,
} from '../../types/graph';
import {
  getProfileAwesomeSinkName,
  machineSupportsPurity,
  profileSupportsRateSplitter,
} from '../../types/profile';
import {
  collectUpstreamNodeIds,
  findNodeScopePath,
  getScopeAtPath,
  useFactoryStore,
} from '../../store/factoryStore';
import { getCookie, setCookie } from '../../utils/cookies';
import { formatItemRateUnit, searchItems } from '../../utils/search';
import {
  computeMachinesAt100ForTargetOutput,
  computeOverclockForTargetOutput,
  getRecipeOutputRatePerMachineAt100,
  roundUpAndUnderclock,
} from '../../utils/overclock';
import { snapRational } from '../../solver/rational';

const COLOR_SWATCHES: Array<{ id: string; hex: string; label: string }> = [
  { id: '', hex: '#94a3b8', label: 'Default' },
  { id: 'emerald', hex: '#10b981', label: 'Emerald' },
  { id: 'sky', hex: '#0ea5e9', label: 'Sky' },
  { id: 'amber', hex: '#f59e0b', label: 'Amber' },
  { id: 'violet', hex: '#8b5cf6', label: 'Violet' },
  { id: 'rose', hex: '#f43f5e', label: 'Rose' },
];

type SummaryTab = 'power' | 'io' | 'machines' | 'bom';

const SUMMARY_TAB_COOKIE = 'sf_forge_ledger_tab';
const VALID_SUMMARY_TABS: readonly SummaryTab[] = ['power', 'io', 'machines', 'bom'];

function loadSavedSummaryTab(): SummaryTab {
  const v = getCookie(SUMMARY_TAB_COOKIE);
  if (v && (VALID_SUMMARY_TABS as readonly string[]).includes(v)) {
    return v as SummaryTab;
  }
  return 'power';
}

export function LedgerDrawer() {
  const profile = useFactoryStore((s) => s.profile);
  const rightPaneOpen = useFactoryStore((s) => s.rightPaneOpen);
  const toggleRightPane = useFactoryStore((s) => s.toggleRightPane);
  const graph = useFactoryStore((s) => s.graph);
  const activePath = useFactoryStore((s) => s.activeSubGraphPath);
  const selectedNodeIds = useFactoryStore((s) => s.selectedNodeIds);
  const selectedNodeId = useFactoryStore((s) => s.selectedNodeId);
  const solverResult = useFactoryStore((s) => s.solverResult);

  const updateNode = useFactoryStore((s) => s.updateNode);
  const autoScaleUpstreamOfNode = useFactoryStore((s) => s.autoScaleUpstreamOfNode);
  const lockUpstreamAutoScaleOfNode = useFactoryStore((s) => s.lockUpstreamAutoScaleOfNode);
  const deleteNode = useFactoryStore((s) => s.deleteNode);
  const deleteNodes = useFactoryStore((s) => s.deleteNodes);
  const duplicateSelection = useFactoryStore((s) => s.duplicateSelection);
  const alignSelectedNodes = useFactoryStore((s) => s.alignSelectedNodes);
  const tidyLayoutActiveScope = useFactoryStore((s) => s.tidyLayoutActiveScope);
  const wrapNodesInSubGraph = useFactoryStore((s) => s.wrapNodesInSubGraph);
  const setSelectedNodeIds = useFactoryStore((s) => s.setSelectedNodeIds);
  const enterSubGraph = useFactoryStore((s) => s.enterSubGraph);
  const setActiveSubGraphPath = useFactoryStore((s) => s.setActiveSubGraphPath);
  const selectEdge = useFactoryStore((s) => s.selectEdge);
  const selectNode = useFactoryStore((s) => s.selectNode);
  const exposePortOnCurrentSubGraph = useFactoryStore((s) => s.exposePortOnCurrentSubGraph);
  const removeSubGraphPort = useFactoryStore((s) => s.removeSubGraphPort);

  const [summaryTab, setSummaryTabState] = useState<SummaryTab>(() => loadSavedSummaryTab());
  const setSummaryTab = (tab: SummaryTab) => {
    setCookie(SUMMARY_TAB_COOKIE, tab);
    setSummaryTabState(tab);
  };
  const [targetOutputItemId, setTargetOutputItemId] = useState<string>('');
  const [targetRateDraft, setTargetRateDraft] = useState<string>('');

  const scope = useMemo(() => getScopeAtPath(graph, activePath), [graph, activePath]);
  const selectedNodeLookup = useMemo(() => {
    if (!selectedNodeId) return null;
    const direct = scope.nodes.find((n) => n.id === selectedNodeId);
    if (direct) {
      return {
        node: direct,
        path: activePath,
        outpostLabels: [] as string[],
        isOutsideActiveScope: false,
      };
    }
    const nested = findNodeScopePath(graph, selectedNodeId);
    if (!nested) return null;
    return {
      node: nested.node,
      path: nested.path,
      outpostLabels: nested.outpostLabels,
      isOutsideActiveScope: true,
    };
  }, [scope.nodes, selectedNodeId, activePath, graph]);
  const selectedNode = selectedNodeLookup?.node ?? null;
  const selectedNodeScope = useMemo(
    () =>
      selectedNodeLookup && selectedNodeLookup.isOutsideActiveScope
        ? getScopeAtPath(graph, selectedNodeLookup.path)
        : scope,
    [graph, scope, selectedNodeLookup]
  );
  const allItems = useMemo(() => (profile ? searchItems(profile, '') : []), [profile]);

  useEffect(() => {
    if (!profile || !selectedNode || selectedNode.kind !== 'machine') {
      setTargetOutputItemId('');
      setTargetRateDraft('');
      return;
    }
    const mNode = selectedNode as MachineNode;
    const rec = profile.recipes[mNode.recipeId];
    const mach = rec ? profile.machines[rec.machineId] : undefined;
    if (!rec || rec.outputs.length === 0) {
      setTargetOutputItemId('');
      setTargetRateDraft('');
      return;
    }
    const chosenItemId = rec.outputs.some((o) => o.itemId === targetOutputItemId)
      ? targetOutputItemId
      : rec.outputs[0].itemId;
    setTargetOutputItemId(chosenItemId);
    const base100 = getRecipeOutputRatePerMachineAt100(
      rec,
      mach,
      chosenItemId,
      mNode.somersloops,
      mNode.purity
    );
    const solvedCount = solverResult?.nodes[mNode.id]?.computedMachineCount;
    const effectiveCount =
      mNode.autoScale && solvedCount !== undefined ? solvedCount : mNode.machineCount || 1;
    const currentTotal = base100 * effectiveCount * (mNode.overclock || 1);
    setTargetRateDraft(String(Math.round(currentTotal * 1000) / 1000));
  }, [
    profile,
    selectedNode?.id,
    selectedNode?.kind === 'machine' ? (selectedNode as MachineNode).recipeId : '',
    selectedNode?.kind === 'machine' ? (selectedNode as MachineNode).machineCount : 0,
    selectedNode?.kind === 'machine' ? (selectedNode as MachineNode).overclock : 0,
    selectedNode?.kind === 'machine' ? (selectedNode as MachineNode).somersloops : 0,
    selectedNode?.kind === 'machine' ? (selectedNode as MachineNode).purity : 'normal',
    selectedNode?.kind === 'machine' ? (selectedNode as MachineNode).autoScale : false,
    targetOutputItemId,
  ]);

  const activeDiagnostics = useMemo(() => {
    if (!solverResult) return [];
    const list: Array<{
      edgeId: string;
      code: string;
      message: string;
      severity: 'error' | 'warning';
    }> = [];
    for (const [edgeId, diags] of Object.entries(solverResult.diagnosticsByEdge)) {
      for (const d of diags) {
        list.push({ edgeId, code: d.code, message: d.message, severity: d.severity });
      }
    }
    return list;
  }, [solverResult]);

  if (!profile || !rightPaneOpen) return null;

  const power = solverResult?.power;
  const hasVariablePower =
    power && Math.abs(power.consumedMaxMW - power.consumedMinMW) > 0.1;
  const missingCount = solverResult?.factoryIO.missingInputs.length ?? 0;

  return (
    <aside
      className="absolute lg:static inset-y-0 right-0 z-40 w-84 max-w-[88vw] shrink-0 flex flex-col border-l h-full overflow-y-auto shadow-2xl lg:shadow-none"
      style={{
        backgroundColor: 'var(--theme-surface)',
        borderColor: 'var(--theme-border)',
        color: 'var(--theme-text)',
      }}
    >
      {/* Pane Header with Collapse Control */}
      <div
        className="px-3 py-2 border-b flex items-center justify-between shrink-0"
        style={{ borderColor: 'var(--theme-border)' }}
      >
        <button
          type="button"
          onClick={toggleRightPane}
          className="p-1 -ml-1 rounded hover:bg-[var(--theme-surface-alt)] text-[var(--theme-text-muted)] hover:text-[var(--theme-text)] cursor-pointer"
          title="Collapse Right Pane (])"
          aria-label="Collapse Right Pane"
        >
          <PanelRightClose className="w-3.5 h-3.5" />
        </button>
        <span className="text-[10px] uppercase tracking-wider font-bold text-[var(--theme-text-muted)]">
          Inspector & Factory Ledger
        </span>
      </div>

      {/* Multi-Selection Batch Actions */}
      {selectedNodeIds.length >= 2 && (
        <section
          className="p-3 border-b border-[var(--theme-border)] space-y-2 text-xs"
          style={{ backgroundColor: 'var(--theme-surface-alt)' }}
        >
          <div className="flex items-center justify-between">
            <span className="font-bold text-[var(--theme-primary)]">
              {selectedNodeIds.length} Buildings Selected
            </span>
            <button
              type="button"
              onClick={() => setSelectedNodeIds([])}
              className="text-[10px] underline text-[var(--theme-text-muted)] cursor-pointer"
            >
              Clear
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1">
            <button
              type="button"
              onClick={() => {
                wrapNodesInSubGraph(
                  selectedNodeIds,
                  `Outpost ${Math.floor(Math.random() * 90 + 10)}`
                );
                setSelectedNodeIds([]);
              }}
              className="inline-flex items-center justify-center gap-1 rounded px-1.5 py-1.5 text-[10px] font-bold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--theme-primary)' }}
            >
              <Layers className="w-3 h-3" /> Outpost
            </button>
            <button
              type="button"
              onClick={duplicateSelection}
              className="inline-flex items-center justify-center gap-1 rounded border px-1.5 py-1.5 text-[10px] font-bold hover:border-[var(--theme-primary)] cursor-pointer"
              style={{ borderColor: 'var(--theme-border)' }}
              title="Duplicate Selected (Ctrl+D)"
            >
              <Copy className="w-3 h-3" /> Clone
            </button>
            <button
              type="button"
              onClick={() => deleteNodes(selectedNodeIds)}
              className="inline-flex items-center justify-center gap-1 rounded border border-red-500/40 bg-red-500/15 px-1.5 py-1.5 text-[10px] font-bold text-red-400 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" /> Delete
            </button>
          </div>
          <div className="pt-1 border-t border-[var(--theme-border)] space-y-1">
            <div className="flex items-center justify-between text-[10px] text-[var(--theme-text-muted)]">
              <span className="font-semibold uppercase tracking-wider">Align &amp; Tidy</span>
              <button
                type="button"
                onClick={() => tidyLayoutActiveScope()}
                className="inline-flex items-center gap-1 font-bold text-[var(--theme-accent)] hover:underline cursor-pointer"
                title="Gently tidy and de-overlap only the selected buildings"
              >
                <LayoutGrid className="w-3 h-3" /> Tidy Selected
              </button>
            </div>
            <div className="grid grid-cols-6 gap-1">
              <button
                type="button"
                onClick={() => alignSelectedNodes('left')}
                className="flex items-center justify-center rounded border py-1 hover:border-[var(--theme-primary)] cursor-pointer"
                style={{ borderColor: 'var(--theme-border)', backgroundColor: 'var(--theme-surface)' }}
                title="Align Left Edges"
              >
                <AlignStartVertical className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => alignSelectedNodes('centerX')}
                className="flex items-center justify-center rounded border py-1 hover:border-[var(--theme-primary)] cursor-pointer"
                style={{ borderColor: 'var(--theme-border)', backgroundColor: 'var(--theme-surface)' }}
                title="Align Vertical Centers (Column)"
              >
                <AlignCenterVertical className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => alignSelectedNodes('top')}
                className="flex items-center justify-center rounded border py-1 hover:border-[var(--theme-primary)] cursor-pointer"
                style={{ borderColor: 'var(--theme-border)', backgroundColor: 'var(--theme-surface)' }}
                title="Align Top Edges"
              >
                <AlignStartHorizontal className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => alignSelectedNodes('centerY')}
                className="flex items-center justify-center rounded border py-1 hover:border-[var(--theme-primary)] cursor-pointer"
                style={{ borderColor: 'var(--theme-border)', backgroundColor: 'var(--theme-surface)' }}
                title="Align Horizontal Middles (Row)"
              >
                <AlignCenterHorizontal className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={selectedNodeIds.length < 3}
                onClick={() => alignSelectedNodes('distributeH')}
                className="flex items-center justify-center rounded border py-1 hover:border-[var(--theme-primary)] disabled:opacity-35 cursor-pointer"
                style={{ borderColor: 'var(--theme-border)', backgroundColor: 'var(--theme-surface)' }}
                title="Distribute Evenly Horizontally (3+ selected)"
              >
                <AlignHorizontalDistributeCenter className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={selectedNodeIds.length < 3}
                onClick={() => alignSelectedNodes('distributeV')}
                className="flex items-center justify-center rounded border py-1 hover:border-[var(--theme-primary)] disabled:opacity-35 cursor-pointer"
                style={{ borderColor: 'var(--theme-border)', backgroundColor: 'var(--theme-surface)' }}
                title="Distribute Evenly Vertically (3+ selected)"
              >
                <AlignVerticalDistributeCenter className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Selected Building Settings */}
      {!selectedNode && selectedNodeIds.length === 0 && (
        <section
          className="p-3 border-b border-[var(--theme-border)] text-[11px] text-[var(--theme-text-muted)] leading-relaxed"
          style={{ backgroundColor: 'var(--theme-surface-alt)' }}
        >
          <strong>Right-click</strong> canvas to add a node, <strong>Right-drag</strong> (or{' '}
          <strong>Shift+Click</strong> / <strong>Select Box</strong>) to multi-select, click any
          building to edit settings, or drag from any port onto empty canvas to spawn &amp; wire a
          recipe.
        </section>
      )}

      {selectedNode && (
        <section className="p-3 border-b border-[var(--theme-border)] space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[var(--theme-primary)]">
              <Sliders className="w-3.5 h-3.5" />
              <span>Building Settings</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={duplicateSelection}
                className="p-1 rounded hover:bg-[var(--theme-surface-alt)] text-[var(--theme-text-muted)] hover:text-[var(--theme-text)] cursor-pointer"
                title="Duplicate Building (Ctrl+D)"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => deleteNode(selectedNode.id)}
                className="p-1 rounded hover:bg-red-500/20 text-red-400 cursor-pointer"
                title="Delete Building"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {selectedNodeLookup?.isOutsideActiveScope && (
            <div
              className="flex items-center justify-between gap-2 rounded border px-2 py-1 text-[10px]"
              style={{
                backgroundColor: 'var(--theme-surface-alt)',
                borderColor: 'var(--theme-border)',
              }}
            >
              <span className="inline-flex items-center gap-1 min-w-0 truncate text-[var(--theme-text-muted)]">
                <Layers className="w-3 h-3 shrink-0 text-[var(--theme-accent)]" />
                <span className="truncate">
                  Outpost:{' '}
                  <strong className="text-[var(--theme-text)]">
                    {selectedNodeLookup.outpostLabels.join(' › ')}
                  </strong>
                </span>
              </span>
              <button
                type="button"
                onClick={() => setActiveSubGraphPath(selectedNodeLookup.path, true)}
                className="shrink-0 font-bold text-[var(--theme-accent)] hover:underline cursor-pointer"
                title="Jump to containing Outpost scope"
              >
                Open
              </button>
            </div>
          )}

          {selectedNode.kind === 'machine' && (() => {
            const mNode = selectedNode as MachineNode;
            const recipe = profile.recipes[mNode.recipeId];
            const machine = recipe ? profile.machines[recipe.machineId] : undefined;
            const maxSloops = machine?.somersloopSlots ?? 0;
            const solvedNode = solverResult?.nodes[mNode.id];
            const sameMachineRecipes = Object.values(profile.recipes)
              .filter((r) => !recipe || r.machineId === recipe.machineId)
              .sort((a, b) => a.name.localeCompare(b.name));

            const effectiveCount =
              mNode.autoScale && solvedNode?.computedMachineCount !== undefined
                ? solvedNode.computedMachineCount
                : mNode.machineCount;
            const isFractional = Math.abs(effectiveCount - Math.round(effectiveCount)) > 1e-3;

            return (
              <div className="space-y-2.5 text-xs">
                <div className="flex items-center gap-2">
                  {machine?.icon && (
                    <img src={machine.icon} alt="" className="w-7 h-7 rounded object-contain shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="font-bold font-display truncate">{machine?.name ?? 'Machine'}</div>
                    <div className="text-[10px] text-[var(--theme-text-muted)]">
                      {solvedNode
                        ? `${Math.round(solvedNode.utilization * 100)}% util • ${
                            solvedNode.powerGeneratedMW > 0
                              ? `+${solvedNode.powerGeneratedMW.toFixed(1)} MW`
                              : `${solvedNode.powerConsumedMW.avg.toFixed(1)} MW`
                          }`
                        : machine?.category}
                    </div>
                  </div>
                </div>

                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--theme-text-muted)]">Active Recipe</span>
                  <select
                    value={mNode.recipeId}
                    onChange={(e) => updateNode(mNode.id, { recipeId: e.target.value })}
                    className="w-full rounded border px-2 py-1 text-xs"
                    style={{
                      backgroundColor: 'var(--theme-bg)',
                      borderColor: 'var(--theme-border)',
                    }}
                  >
                    {sameMachineRecipes.map((r) => {
                      const mainOut = r.outputs[0];
                      const mainOutItem = mainOut ? profile.items[mainOut.itemId] : undefined;
                      const rate100 = mainOut ? (mainOut.amount / r.durationSec) * 60 : null;
                      return (
                        <option key={r.id} value={r.id}>
                          {r.name}
                          {rate100 !== null
                            ? ` — ${snapRational(rate100).formatted}${formatItemRateUnit(mainOutItem)}`
                            : ''}
                          {r.isAlternate ? ' [ALT]' : ''}
                        </option>
                      );
                    })}
                  </select>
                </label>

                {machineSupportsPurity(machine) && (() => {
                  const activePurity: ResourceNodePurity = mNode.purity ?? 'normal';
                  const purityOptions: Array<{
                    id: ResourceNodePurity;
                    label: string;
                    mult: string;
                    activeClass: string;
                  }> = [
                    {
                      id: 'impure',
                      label: 'Impure',
                      mult: '0.5×',
                      activeClass: 'bg-amber-600 text-white border-amber-500',
                    },
                    {
                      id: 'normal',
                      label: 'Normal',
                      mult: '1×',
                      activeClass: 'bg-sky-600 text-white border-sky-500',
                    },
                    {
                      id: 'pure',
                      label: 'Pure',
                      mult: '2×',
                      activeClass: 'bg-emerald-600 text-white border-emerald-500',
                    },
                  ];
                  return (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-[var(--theme-text-muted)]">
                        <span>Resource Node Purity</span>
                        <span className="font-mono font-bold text-[var(--theme-text)]">
                          {PURITY_MULTIPLIER[activePurity]}×
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1">
                        {purityOptions.map((opt) => {
                          const isAct = activePurity === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => updateNode(mNode.id, { purity: opt.id })}
                              className={`rounded-md border px-1.5 py-1 text-[10px] font-bold transition cursor-pointer ${
                                isAct
                                  ? opt.activeClass
                                  : 'hover:border-[var(--theme-primary)] text-[var(--theme-text)]'
                              }`}
                              style={
                                !isAct
                                  ? {
                                      backgroundColor: 'var(--theme-surface-alt)',
                                      borderColor: 'var(--theme-border)',
                                    }
                                  : undefined
                              }
                            >
                              {opt.label} ({opt.mult})
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                {recipe && (() => {
                  const purityMult = getNodePurityMultiplier(mNode, machine);
                  const activePurity: ResourceNodePurity = mNode.purity ?? 'normal';
                  return (
                  <div
                    className="rounded-lg border px-2 py-1.5 space-y-1 text-[10px]"
                    style={{
                      backgroundColor: 'var(--theme-surface-alt)',
                      borderColor: 'var(--theme-border)',
                    }}
                  >
                    <div className="flex items-center justify-between text-[var(--theme-text-muted)]">
                      <span className="font-bold uppercase tracking-wider">
                        1× Machine @ 100%
                        {machineSupportsPurity(machine) && activePurity !== 'normal'
                          ? ` (${activePurity})`
                          : ''}
                      </span>
                      <span className="font-mono">
                        {recipe.durationSec}s
                        {machine && machine.powerMW > 0 ? ` · ${machine.powerMW} MW` : ''}
                      </span>
                    </div>

                    {recipe.outputs.length > 0 && (
                      <div className="space-y-0.5 font-mono">
                        {recipe.outputs.map((out) => {
                          const it = profile.items[out.itemId];
                          const base100 = (out.amount / recipe.durationSec) * 60 * purityMult;
                          const sloopMult =
                            maxSloops > 0 && mNode.somersloops > 0
                              ? 1 + Math.min(mNode.somersloops, maxSloops) / maxSloops
                              : 1;
                          return (
                            <div
                              key={`m100-out-${out.itemId}`}
                              className="flex items-center justify-between gap-1.5"
                            >
                              <span className="inline-flex items-center gap-1 min-w-0 truncate text-[var(--theme-text)]">
                                <span className="text-[var(--theme-primary)] font-bold">Out</span>
                                {it?.icon && (
                                  <img
                                    src={it.icon}
                                    alt=""
                                    className="w-3.5 h-3.5 object-contain shrink-0"
                                  />
                                )}
                                <span className="truncate">{it?.name ?? out.itemId}</span>
                              </span>
                              <span className="font-bold text-[var(--theme-primary)] shrink-0">
                                {snapRational(base100).formatted}
                                {formatItemRateUnit(it)}
                                {sloopMult > 1 && (
                                  <span className="text-fuchsia-500">
                                    {' '}
                                    ({snapRational(base100 * sloopMult).formatted} slooped)
                                  </span>
                                )}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {recipe.inputs.length > 0 && (
                      <div className="space-y-0.5 font-mono text-[var(--theme-text-muted)]">
                        {recipe.inputs.map((inp) => {
                          const it = profile.items[inp.itemId];
                          const base100 = (inp.amount / recipe.durationSec) * 60;
                          return (
                            <div
                              key={`m100-in-${inp.itemId}`}
                              className="flex items-center justify-between gap-1.5"
                            >
                              <span className="inline-flex items-center gap-1 min-w-0 truncate">
                                <span>In</span>
                                {it?.icon && (
                                  <img
                                    src={it.icon}
                                    alt=""
                                    className="w-3.5 h-3.5 object-contain shrink-0"
                                  />
                                )}
                                <span className="truncate">{it?.name ?? inp.itemId}</span>
                              </span>
                              <span className="shrink-0">
                                {snapRational(base100).formatted}
                                {formatItemRateUnit(it)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  );
                })()}

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[var(--theme-text-muted)]">
                    <span>Machine Count</span>
                    <label className="inline-flex items-center gap-1 cursor-pointer select-none text-[10px]">
                      <input
                        type="checkbox"
                        checked={Boolean(mNode.autoScale)}
                        onChange={(e) =>
                          updateNode(mNode.id, {
                            autoScale: e.target.checked,
                            ...(e.target.checked
                              ? { machineCount: 1 }
                              : solvedNode?.computedMachineCount
                                ? { machineCount: Math.max(0.1, solvedNode.computedMachineCount) }
                                : {}),
                          })
                        }
                        className="accent-[var(--theme-accent)]"
                      />
                      <span className="font-semibold text-[var(--theme-accent)]">Auto-Size</span>
                    </label>
                  </div>

                  {(() => {
                    const upstreamIds = collectUpstreamNodeIds(selectedNodeScope, mNode.id);
                    const upstreamMachines = selectedNodeScope.nodes.filter(
                      (n): n is MachineNode => n.kind === 'machine' && upstreamIds.has(n.id)
                    );
                    const upstreamSources = selectedNodeScope.nodes.filter(
                      (n): n is SourceNode => n.kind === 'source' && upstreamIds.has(n.id)
                    );
                    const lockedSrcCount = upstreamSources.filter((s) => s.locked).length;
                    const anyUpstreamAuto =
                      upstreamMachines.some((m) => m.autoScale) ||
                      upstreamSources.some((s) => s.autoSupply && !s.locked);

                    if (upstreamMachines.length === 0 && upstreamSources.length === 0) return null;

                    return (
                      <div className="flex items-center gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => autoScaleUpstreamOfNode(mNode.id)}
                          className="flex-1 inline-flex items-center justify-center gap-1 rounded border px-2 py-1 text-[10px] font-bold hover:border-[var(--theme-accent)] text-[var(--theme-accent)] cursor-pointer"
                          style={{
                            backgroundColor: 'var(--theme-surface-alt)',
                            borderColor: 'var(--theme-border)',
                          }}
                          title="Enable Auto-Size on all upstream machines (and Auto-Supply on unlocked resources). Locked resources keep their exact limit."
                        >
                          <Scale className="w-3 h-3 shrink-0" />
                          <span>
                            Auto-Size All Upstream ({upstreamMachines.length})
                          </span>
                        </button>
                        {anyUpstreamAuto && (
                          <button
                            type="button"
                            onClick={() => lockUpstreamAutoScaleOfNode(mNode.id)}
                            className="rounded border px-2 py-1 text-[10px] font-semibold hover:border-[var(--theme-primary)] text-[var(--theme-text-muted)] hover:text-[var(--theme-text)] cursor-pointer shrink-0"
                            style={{
                              backgroundColor: 'var(--theme-surface-alt)',
                              borderColor: 'var(--theme-border)',
                            }}
                            title="Bake current solved upstream counts back into fixed numbers"
                          >
                            Bake
                          </button>
                        )}
                        {lockedSrcCount > 0 && (
                          <span
                            className="inline-flex items-center gap-0.5 text-[9px] font-semibold text-amber-600 dark:text-amber-400 shrink-0"
                            title={`${lockedSrcCount} locked resource limit${lockedSrcCount > 1 ? 's' : ''} will be respected as upper cap${lockedSrcCount > 1 ? 's' : ''}`}
                          >
                            <Lock className="w-3 h-3" />
                            {lockedSrcCount}
                          </span>
                        )}
                      </div>
                    );
                  })()}

                  {mNode.autoScale ? (
                    <div
                      className="rounded border px-2 py-1 text-xs font-mono text-[var(--theme-accent)] flex items-center justify-between"
                      style={{
                        backgroundColor: 'var(--theme-bg)',
                        borderColor: 'var(--theme-border)',
                      }}
                    >
                      <span>
                        Solved: {snapRational(solvedNode?.computedMachineCount ?? 0).formatted}×
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const c = solvedNode?.computedMachineCount ?? 1;
                          const rounded = roundUpAndUnderclock(c, mNode.overclock);
                          updateNode(mNode.id, {
                            autoScale: false,
                            machineCount: rounded.machineCount,
                            overclock: rounded.overclock,
                          });
                        }}
                        className="text-[10px] underline cursor-pointer"
                      >
                        Lock Rounded
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={0.1}
                        max={1000000}
                        step={0.5}
                        value={mNode.machineCount}
                        onChange={(e) =>
                          updateNode(mNode.id, {
                            machineCount: Math.max(0.1, Number(e.target.value) || 1),
                          })
                        }
                        className="flex-1 min-w-0 rounded border px-2 py-1 text-xs font-mono"
                        style={{
                          backgroundColor: 'var(--theme-bg)',
                          borderColor: 'var(--theme-border)',
                        }}
                      />
                      {(isFractional || mNode.overclock > 1.001) && (
                        <button
                          type="button"
                          onClick={() => {
                            const rounded = roundUpAndUnderclock(mNode.machineCount, mNode.overclock);
                            updateNode(mNode.id, rounded);
                          }}
                          className="inline-flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-semibold hover:border-[var(--theme-primary)] shrink-0 cursor-pointer"
                          style={{ borderColor: 'var(--theme-border)' }}
                          title="Round up to whole physical machines & underclock evenly to save MW"
                        >
                          <Scale className="w-3 h-3" />
                          Round
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[var(--theme-text-muted)]">
                    <span>Overclock</span>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={1}
                        max={250}
                        step="any"
                        value={Math.round(mNode.overclock * 10000) / 100}
                        onChange={(e) => {
                          const pct = Math.max(1, Math.min(250, Number(e.target.value) || 100));
                          updateNode(mNode.id, { overclock: pct / 100 });
                        }}
                        className="w-18 rounded border px-1.5 py-0.5 text-right font-mono text-[11px]"
                        style={{
                          backgroundColor: 'var(--theme-bg)',
                          borderColor: 'var(--theme-border)',
                        }}
                      />
                      <span>%</span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={250}
                    step={1}
                    value={Math.round(mNode.overclock * 100)}
                    onChange={(e) =>
                      updateNode(mNode.id, { overclock: Number(e.target.value) / 100 })
                    }
                    className="w-full accent-[var(--theme-primary)]"
                  />
                </div>

                {/* Target Output Rate -> Auto-Calculate Overclock */}
                {recipe && recipe.outputs.length > 0 && (() => {
                  const activeOutId = recipe.outputs.some((o) => o.itemId === targetOutputItemId)
                    ? targetOutputItemId
                    : recipe.outputs[0].itemId;
                  const outItem = profile.items[activeOutId];
                  const base100 = getRecipeOutputRatePerMachineAt100(
                    recipe,
                    machine,
                    activeOutId,
                    mNode.somersloops
                  );
                  const maxAt250 = base100 * (mNode.machineCount || 1) * 2.5;

                  const applyTargetOverclock = () => {
                    const desired = Number(targetRateDraft);
                    if (!Number.isFinite(desired) || desired <= 0) return;
                    const { machineCount, overclock } = computeOverclockForTargetOutput(
                      mNode,
                      recipe,
                      machine,
                      activeOutId,
                      desired,
                      true
                    );
                    updateNode(mNode.id, { autoScale: false, machineCount, overclock });
                  };

                  const applyAt100Clock = () => {
                    const desired = Number(targetRateDraft);
                    if (!Number.isFinite(desired) || desired <= 0) return;
                    const { machineCount, overclock } = computeMachinesAt100ForTargetOutput(
                      mNode,
                      recipe,
                      machine,
                      activeOutId,
                      desired
                    );
                    updateNode(mNode.id, { autoScale: false, machineCount, overclock });
                  };

                  return (
                    <div
                      className="rounded-lg border p-2 space-y-1.5"
                      style={{
                        backgroundColor: 'var(--theme-surface-alt)',
                        borderColor: 'var(--theme-border)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-1 text-[11px] font-semibold">
                        <span className="inline-flex items-center gap-1 text-[var(--theme-primary)]">
                          <Target className="w-3.5 h-3.5" />
                          Target Output
                        </span>
                        <span className="text-[10px] font-mono text-[var(--theme-text-muted)]">
                          250%: {snapRational(maxAt250).formatted}
                          {formatItemRateUnit(outItem)}
                        </span>
                      </div>

                      {recipe.outputs.length > 1 && (
                        <select
                          value={activeOutId}
                          onChange={(e) => setTargetOutputItemId(e.target.value)}
                          className="w-full rounded border px-2 py-0.5 text-[11px]"
                          style={{
                            backgroundColor: 'var(--theme-bg)',
                            borderColor: 'var(--theme-border)',
                          }}
                        >
                          {recipe.outputs.map((o) => (
                            <option key={o.itemId} value={o.itemId}>
                              {profile.items[o.itemId]?.name ?? o.itemId}
                            </option>
                          ))}
                        </select>
                      )}

                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0.01}
                          step="any"
                          value={targetRateDraft}
                          onChange={(e) => setTargetRateDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') applyTargetOverclock();
                          }}
                          placeholder="Exact rate/min"
                          className="flex-1 min-w-0 rounded border px-2 py-1 text-xs font-mono font-bold"
                          style={{
                            backgroundColor: 'var(--theme-bg)',
                            borderColor: 'var(--theme-border)',
                          }}
                        />
                        <span className="text-[10px] text-[var(--theme-text-muted)] shrink-0">
                          {formatItemRateUnit(outItem)}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={applyTargetOverclock}
                          className="rounded px-2 py-1 text-[10px] font-bold text-white cursor-pointer"
                          style={{ backgroundColor: 'var(--theme-primary)' }}
                        >
                          Set Overclock
                        </button>
                        <button
                          type="button"
                          onClick={applyAt100Clock}
                          className="rounded border px-2 py-1 text-[10px] font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
                          style={{ borderColor: 'var(--theme-border)' }}
                        >
                          Match @ 100%
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {maxSloops > 0 && (
                  <label className="block space-y-1">
                    <div className="flex justify-between text-[11px] text-[var(--theme-text-muted)]">
                      <span className="inline-flex items-center gap-1">
                        <Sparkles className="w-3 h-3 text-fuchsia-600 dark:text-fuchsia-400" /> Somersloops
                      </span>
                      <span className="font-mono font-semibold text-fuchsia-600 dark:text-fuchsia-400">
                        {mNode.somersloops} / {maxSloops} (
                        {(1 + mNode.somersloops / maxSloops).toFixed(2)}×)
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={maxSloops}
                      step={1}
                      value={mNode.somersloops}
                      onChange={(e) =>
                        updateNode(mNode.id, { somersloops: Number(e.target.value) })
                      }
                      className="w-full accent-fuchsia-500"
                    />
                  </label>
                )}
              </div>
            );
          })()}

          {(selectedNode.kind === 'splitter' ||
            selectedNode.kind === 'priority_splitter' ||
            selectedNode.kind === 'rate_splitter' ||
            selectedNode.kind === 'merger' ||
            selectedNode.kind === 'priority_merger') && (
            <div className="space-y-2 text-xs">
              <label className="block space-y-1">
                <span className="text-[11px] text-[var(--theme-text-muted)]">Label</span>
                <input
                  type="text"
                  value={selectedNode.label ?? ''}
                  placeholder={selectedNode.kind.replace('_', ' ')}
                  onChange={(e) =>
                    updateNode(selectedNode.id, { label: e.target.value || undefined })
                  }
                  className="w-full rounded border px-2 py-1 text-xs"
                  style={{
                    backgroundColor: 'var(--theme-bg)',
                    borderColor: 'var(--theme-border)',
                  }}
                />
              </label>

              {selectedNode.kind === 'rate_splitter' && profileSupportsRateSplitter(profile) && (() => {
                const rsNode = selectedNode as RateSplitterNode;
                const limits = rsNode.outputLimits ?? [null, null, null];
                const updateLimit = (idx: 0 | 1 | 2, raw: string) => {
                  const next: [number | null, number | null, number | null] = [
                    limits[0] ?? null,
                    limits[1] ?? null,
                    limits[2] ?? null,
                  ];
                  if (!raw.trim()) {
                    next[idx] = null;
                  } else {
                    const num = Number(raw);
                    if (Number.isFinite(num) && num >= 0) next[idx] = num;
                  }
                  updateNode(rsNode.id, { outputLimits: next });
                };
                return (
                  <div
                    className="rounded-lg border p-2 space-y-1.5"
                    style={{
                      backgroundColor: 'var(--theme-surface-alt)',
                      borderColor: 'var(--theme-border)',
                    }}
                  >
                    <div className="text-[10px] font-bold uppercase text-sky-600 dark:text-sky-400">
                      Per-Output Rate Caps (/min, blank = Overflow)
                    </div>
                    {(['Left (Top)', 'Center (Mid)', 'Right (Bot)'] as const).map((lbl, i) => {
                      const idx = i as 0 | 1 | 2;
                      return (
                        <label key={lbl} className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-[var(--theme-text-muted)]">{lbl}</span>
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={limits[idx] !== null && limits[idx] !== undefined ? limits[idx] : ''}
                            onChange={(e) => updateLimit(idx, e.target.value)}
                            placeholder="∞ Overflow"
                            className="w-24 rounded border px-2 py-0.5 text-right font-mono text-xs"
                            style={{
                              backgroundColor: 'var(--theme-bg)',
                              borderColor: 'var(--theme-border)',
                            }}
                          />
                        </label>
                      );
                    })}
                  </div>
                );
              })()}

              {selectedNode.kind === 'splitter' && (
                <div
                  className={
                    profileSupportsRateSplitter(profile) ? 'grid grid-cols-2 gap-1.5' : 'block'
                  }
                >
                  <button
                    type="button"
                    onClick={() =>
                      updateNode(selectedNode.id, {
                        kind: 'priority_splitter',
                        label: 'Priority Splitter',
                      })
                    }
                    className="w-full rounded-md border px-2 py-1.5 text-[11px] font-semibold hover:border-emerald-500 text-emerald-600 dark:text-emerald-400 cursor-pointer"
                    style={{ borderColor: 'var(--theme-border)' }}
                  >
                    Priority Split
                  </button>
                  {profileSupportsRateSplitter(profile) && (
                    <button
                      type="button"
                      onClick={() => {
                        const rsMach = Object.values(profile.machines).find(
                          (m) => m.logisticsRole === 'rate_splitter'
                        );
                        if (!rsMach) return;
                        updateNode(selectedNode.id, {
                          kind: 'rate_splitter',
                          machineId: rsMach.id,
                          label: rsMach.name,
                          outputLimits: [null, null, null],
                        });
                      }}
                      className="w-full rounded-md border px-2 py-1.5 text-[11px] font-semibold hover:border-sky-500 text-sky-600 dark:text-sky-400 cursor-pointer"
                      style={{ borderColor: 'var(--theme-border)' }}
                    >
                      Rate Splitter
                    </button>
                  )}
                </div>
              )}

              {(selectedNode.kind === 'priority_splitter' || selectedNode.kind === 'rate_splitter') && (
                <button
                  type="button"
                  onClick={() =>
                    updateNode(selectedNode.id, { kind: 'splitter', label: 'Splitter' })
                  }
                  className="w-full rounded-md border px-2.5 py-1.5 text-xs font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
                  style={{ borderColor: 'var(--theme-border)' }}
                >
                  Convert to Regular Splitter
                </button>
              )}

              {selectedNode.kind === 'merger' && (
                <button
                  type="button"
                  onClick={() =>
                    updateNode(selectedNode.id, {
                      kind: 'priority_merger',
                      label: 'Priority Merger',
                    })
                  }
                  className="w-full rounded-md border px-2.5 py-1.5 text-xs font-semibold hover:border-emerald-500 text-emerald-600 dark:text-emerald-400 cursor-pointer"
                  style={{ borderColor: 'var(--theme-border)' }}
                >
                  Upgrade to Priority Merger
                </button>
              )}

              {selectedNode.kind === 'priority_merger' && (
                <button
                  type="button"
                  onClick={() =>
                    updateNode(selectedNode.id, { kind: 'merger', label: 'Merger' })
                  }
                  className="w-full rounded-md border px-2.5 py-1.5 text-xs font-semibold hover:border-[var(--theme-primary)] cursor-pointer"
                  style={{ borderColor: 'var(--theme-border)' }}
                >
                  Convert to Regular Merger
                </button>
              )}
            </div>
          )}

          {selectedNode.kind === 'source' && (() => {
            const sNode = selectedNode as SourceNode;
            return (
              <div className="space-y-2 text-xs">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--theme-text-muted)]">Source Item</span>
                  <select
                    value={sNode.itemId}
                    onChange={(e) => updateNode(sNode.id, { itemId: e.target.value })}
                    className="w-full rounded border px-2 py-1 text-xs"
                    style={{
                      backgroundColor: 'var(--theme-bg)',
                      borderColor: 'var(--theme-border)',
                    }}
                  >
                    {allItems.map((it) => (
                      <option key={it.id} value={it.id}>
                        {it.name}
                        {it.aliases?.[0] ? ` [${it.aliases[0]}]` : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[var(--theme-text-muted)]">
                    <span>Supply Rate (/min or m³/min)</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateNode(sNode.id, {
                          locked: !sNode.locked,
                          ...( !sNode.locked ? { autoSupply: false } : {}),
                        })
                      }
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold border cursor-pointer ${
                        sNode.locked
                          ? 'bg-amber-500/15 border-amber-500/50 text-amber-700 dark:text-amber-300'
                          : 'border-[var(--theme-border)] text-[var(--theme-text-muted)] hover:text-[var(--theme-text)]'
                      }`}
                      title={
                        sNode.locked
                          ? 'Locked to this limit (Auto-Size All Upstream will cap at this rate)'
                          : 'Click to lock this resource to a fixed upper limit'
                      }
                    >
                      {sNode.locked ? (
                        <>
                          <Lock className="w-3 h-3" /> Locked
                        </>
                      ) : (
                        <>
                          <Unlock className="w-3 h-3" /> Unlocked
                        </>
                      )}
                    </button>
                  </div>
                  <input
                    type="number"
                    min={0}
                    step={10}
                    disabled={Boolean(sNode.autoSupply && !sNode.locked)}
                    value={sNode.ratePerMin}
                    onChange={(e) =>
                      updateNode(sNode.id, {
                        ratePerMin: Math.max(0, Number(e.target.value) || 0),
                        autoSupply: false,
                        locked: true,
                      })
                    }
                    className="w-full rounded border px-2 py-1 text-xs font-mono disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--theme-bg)',
                      borderColor: 'var(--theme-border)',
                    }}
                  />
                  <label className="flex items-center gap-2 pt-0.5 cursor-pointer select-none text-[11px]">
                    <input
                      type="checkbox"
                      checked={Boolean(sNode.autoSupply && !sNode.locked)}
                      onChange={(e) =>
                        updateNode(sNode.id, {
                          autoSupply: e.target.checked,
                          ...(e.target.checked ? { locked: false } : {}),
                        })
                      }
                      className="accent-[var(--theme-accent)]"
                    />
                    <span className="text-[var(--theme-text-muted)]">
                      Auto-Supply (unlimited demand)
                    </span>
                  </label>
                </div>

                {(() => {
                  const extRecipes = Object.values(profile.recipes)
                    .filter((r) => {
                      const m = profile.machines[r.machineId];
                      return (
                        machineSupportsPurity(m) &&
                        r.inputs.length === 0 &&
                        r.outputs.some((o) => o.itemId === sNode.itemId)
                      );
                    })
                    .sort((a, b) => {
                      const ra = (a.outputs[0]?.amount ?? 0) / a.durationSec;
                      const rb = (b.outputs[0]?.amount ?? 0) / b.durationSec;
                      return ra - rb;
                    });
                  if (extRecipes.length === 0) return null;
                  return (
                    <div
                      className="rounded-lg border p-2 space-y-1.5"
                      style={{
                        backgroundColor: 'var(--theme-surface-alt)',
                        borderColor: 'var(--theme-border)',
                      }}
                    >
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-muted)]">
                        Node Purity Presets (100% Clock)
                      </div>
                      <div className="space-y-1">
                        {extRecipes.map((r) => {
                          const mach = profile.machines[r.machineId];
                          const out = r.outputs.find((o) => o.itemId === sNode.itemId)!;
                          const normalRate = (out.amount / r.durationSec) * 60;
                          const shortMach = (mach?.name ?? r.name)
                            .replace(/^Miner\s+/i, '')
                            .replace(/\s+Extractor$/i, '')
                            .replace(/\s+Pressurizer$/i, '');
                          return (
                            <div key={r.id} className="grid grid-cols-4 gap-1 items-center text-[10px]">
                              <span
                                className="font-semibold text-[var(--theme-text-muted)] truncate"
                                title={mach?.name}
                              >
                                {shortMach}
                              </span>
                              {(
                                [
                                  { id: 'impure', label: 'Imp', mult: 0.5, cls: 'hover:border-amber-500 text-amber-600 dark:text-amber-400' },
                                  { id: 'normal', label: 'Nrm', mult: 1.0, cls: 'hover:border-sky-500 text-sky-600 dark:text-sky-400' },
                                  { id: 'pure', label: 'Pure', mult: 2.0, cls: 'hover:border-emerald-500 text-emerald-600 dark:text-emerald-400' },
                                ] as const
                              ).map((p) => {
                                const rate = Math.round(normalRate * p.mult * 100) / 100;
                                const isMatch =
                                  !sNode.autoSupply && Math.abs(sNode.ratePerMin - rate) < 1e-3;
                                return (
                                  <button
                                    key={p.id}
                                    type="button"
                                    onClick={() =>
                                      updateNode(sNode.id, {
                                        ratePerMin: rate,
                                        autoSupply: false,
                                        locked: true,
                                      })
                                    }
                                    className={`rounded border px-1 py-0.5 font-mono font-bold cursor-pointer transition ${
                                      isMatch
                                        ? 'text-white border-[var(--theme-primary)]'
                                        : p.cls
                                    }`}
                                    style={{
                                      backgroundColor: isMatch
                                        ? 'var(--theme-primary)'
                                        : 'var(--theme-bg)',
                                      borderColor: isMatch
                                        ? 'var(--theme-primary)'
                                        : 'var(--theme-border)',
                                    }}
                                    title={`${mach?.name} on ${p.id} node @ 100% = ${rate}/min`}
                                  >
                                    {p.label} {rate}
                                  </button>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>
            );
          })()}

          {selectedNode.kind === 'sink' && (() => {
            const skNode = selectedNode as SinkNode;
            return (
              <div className="space-y-2 text-xs">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--theme-text-muted)]">Label</span>
                  <input
                    type="text"
                    value={skNode.label ?? ''}
                    placeholder={
                      skNode.sinkMode === 'awesome'
                        ? getProfileAwesomeSinkName(profile)
                        : 'Target / Storage'
                    }
                    onChange={(e) => updateNode(skNode.id, { label: e.target.value || undefined })}
                    className="w-full rounded border px-2 py-1 text-xs"
                    style={{
                      backgroundColor: 'var(--theme-bg)',
                      borderColor: 'var(--theme-border)',
                    }}
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--theme-text-muted)]">Endpoint Mode</span>
                  <select
                    value={skNode.sinkMode ?? 'storage'}
                    onChange={(e) =>
                      updateNode(skNode.id, {
                        sinkMode: e.target.value as 'storage' | 'awesome',
                      })
                    }
                    className="w-full rounded border px-2 py-1 text-xs"
                    style={{
                      backgroundColor: 'var(--theme-bg)',
                      borderColor: 'var(--theme-border)',
                    }}
                  >
                    <option value="storage">Target Output / Fluid Drain (0 MW)</option>
                    <option value="awesome">
                      {getProfileAwesomeSinkName(profile)} (30 MW + Points)
                    </option>
                  </select>
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(skNode.isOverflowSink)}
                    onChange={(e) => updateNode(skNode.id, { isOverflowSink: e.target.checked })}
                    className="accent-[var(--theme-primary)]"
                  />
                  <span>Overflow only (drains excess after consumers)</span>
                </label>
              </div>
            );
          })()}

          {selectedNode.kind === 'note' && (() => {
            const nNode = selectedNode as NoteNode;
            return (
              <div className="space-y-2 text-xs">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--theme-text-muted)]">Note Title</span>
                  <input
                    type="text"
                    value={nNode.title ?? ''}
                    onChange={(e) => updateNode(nNode.id, { title: e.target.value })}
                    className="w-full rounded border px-2 py-1 text-xs"
                    style={{
                      backgroundColor: 'var(--theme-bg)',
                      borderColor: 'var(--theme-border)',
                    }}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--theme-text-muted)]">Note Body</span>
                  <textarea
                    rows={4}
                    value={nNode.text}
                    onChange={(e) => updateNode(nNode.id, { text: e.target.value })}
                    className="w-full rounded border px-2 py-1 text-xs resize-y"
                    style={{
                      backgroundColor: 'var(--theme-bg)',
                      borderColor: 'var(--theme-border)',
                    }}
                  />
                </label>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-[var(--theme-text-muted)]">Color:</span>
                  {COLOR_SWATCHES.filter((c) => c.id).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => updateNode(nNode.id, { color: c.id })}
                      className={`w-5 h-5 rounded-full border-2 cursor-pointer ${
                        nNode.color === c.id
                          ? 'border-[var(--theme-surface)] ring-2 ring-[var(--theme-text)] scale-110'
                          : 'border-transparent'
                      }`}
                      style={{ backgroundColor: c.hex }}
                      title={c.label}
                    />
                  ))}
                </div>
              </div>
            );
          })()}

          {selectedNode.kind === 'subgraph' && (() => {
            const sgNode = selectedNode as SubGraphNode;
            return (
              <div className="space-y-2 text-xs">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--theme-text-muted)]">Outpost Name</span>
                  <input
                    type="text"
                    value={sgNode.label}
                    onChange={(e) => updateNode(sgNode.id, { label: e.target.value })}
                    className="w-full rounded border px-2 py-1 text-xs"
                    style={{
                      backgroundColor: 'var(--theme-bg)',
                      borderColor: 'var(--theme-border)',
                    }}
                  />
                </label>

                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-[var(--theme-text-muted)]">Color:</span>
                  {COLOR_SWATCHES.map((c) => (
                    <button
                      key={c.id || 'default'}
                      type="button"
                      onClick={() => updateNode(sgNode.id, { color: c.id || undefined })}
                      className={`w-5 h-5 rounded-full border-2 cursor-pointer ${
                        (sgNode.color ?? '') === c.id
                          ? 'border-[var(--theme-surface)] ring-2 ring-[var(--theme-text)] scale-110'
                          : 'border-transparent'
                      }`}
                      style={{ backgroundColor: c.hex }}
                      title={c.label}
                    />
                  ))}
                </div>

                {(sgNode.inputPorts.length > 0 || sgNode.outputPorts.length > 0) && (
                  <div className="space-y-1 pt-1">
                    <div className="text-[10px] font-bold uppercase text-[var(--theme-text-muted)]">
                      Boundary Ports
                    </div>
                    {sgNode.inputPorts.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between text-[11px] rounded border px-2 py-0.5 border-[var(--theme-border)]"
                      >
                        <span className="truncate">IN: {p.label}</span>
                        <button
                          type="button"
                          onClick={() => removeSubGraphPort(sgNode.id, p.id)}
                          className="p-0.5 text-red-400 hover:bg-red-500/20 rounded cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                    {sgNode.outputPorts.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between text-[11px] rounded border px-2 py-0.5 border-[var(--theme-border)]"
                      >
                        <span className="truncate">OUT: {p.label}</span>
                        <button
                          type="button"
                          onClick={() => removeSubGraphPort(sgNode.id, p.id)}
                          className="p-0.5 text-red-400 hover:bg-red-500/20 rounded cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => enterSubGraph(sgNode.id)}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-bold text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--theme-primary)' }}
                >
                  <Layers className="w-3.5 h-3.5" /> Open Outpost Sub-Graph
                </button>
              </div>
            );
          })()}

          {(selectedNodeLookup?.path.length ?? 0) > 0 && selectedNode.kind === 'machine' && (() => {
            const mNode = selectedNode as MachineNode;
            const recipe = profile.recipes[mNode.recipeId];
            const nodeScopePath = selectedNodeLookup?.path ?? activePath;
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
          })()}
        </section>
      )}

      {/* Diagnostics Alert List */}
      {activeDiagnostics.length > 0 && (
        <section className="p-3 border-b border-[var(--theme-border)] space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-red-600 dark:text-red-400">
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Diagnostics ({activeDiagnostics.length})</span>
          </div>
          <div className="space-y-1 max-h-32 overflow-y-auto">
            {activeDiagnostics.map((d, i) => (
              <button
                key={`${d.edgeId}_${i}`}
                type="button"
                onClick={() => selectEdge(d.edgeId)}
                className={`w-full text-left rounded-md border px-2 py-1 text-[11px] flex items-start gap-1.5 cursor-pointer ${
                  d.severity === 'error'
                    ? 'bg-red-500/15 border-red-500/40 text-red-700 dark:text-red-300'
                    : 'bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-300'
                }`}
              >
                {d.severity === 'error' ? (
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                )}
                <span className="leading-snug">{d.message}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Factory Summary Tabs (Power | I/O | Machines | BOM) */}
      <div className="grid grid-cols-4 border-b border-[var(--theme-border)] text-[11px] font-bold">
        {(
          [
            { id: 'power', label: 'Power', icon: Zap },
            { id: 'io', label: missingCount > 0 ? `I/O (${missingCount})` : 'I/O', icon: ArrowRightLeft },
            { id: 'machines', label: 'Bldgs', icon: Cpu },
            { id: 'bom', label: 'BOM', icon: Package },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = summaryTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSummaryTab(t.id)}
              className={`flex items-center justify-center gap-1 py-2 border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-[var(--theme-primary)] text-[var(--theme-primary)]'
                  : 'border-transparent text-[var(--theme-text-muted)] hover:text-[var(--theme-text)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      <div className="p-3 flex-1 space-y-2.5 text-xs">
        {summaryTab === 'power' && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <div
                className="rounded-lg border p-2"
                style={{
                  backgroundColor: 'var(--theme-surface-alt)',
                  borderColor: 'var(--theme-border)',
                }}
              >
                <div className="text-[10px] text-[var(--theme-text-muted)]">Consumed (Avg)</div>
                <div className="text-sm font-mono font-bold">
                  {(power?.consumedAvgMW ?? 0).toFixed(1)} MW
                </div>
                {hasVariablePower && power && (
                  <div className="text-[9px] font-mono text-[var(--theme-text-muted)]">
                    Min {power.consumedMinMW.toFixed(0)} / Max {power.consumedMaxMW.toFixed(0)} MW
                  </div>
                )}
              </div>

              <div
                className="rounded-lg border p-2"
                style={{
                  backgroundColor: 'var(--theme-surface-alt)',
                  borderColor: 'var(--theme-border)',
                }}
              >
                <div className="text-[10px] text-[var(--theme-text-muted)]">Generated</div>
                <div className="text-sm font-mono font-bold text-emerald-500">
                  +{(power?.boostedGeneratedMW ?? 0).toFixed(1)} MW
                </div>
                {(power?.powerBoostPercent ?? 0) > 0 && (
                  <div className="text-[9px] font-mono text-fuchsia-600 dark:text-fuchsia-400 font-semibold">
                    +{power!.powerBoostPercent.toFixed(0)}% Augmenter Boost
                  </div>
                )}
                {(power?.boilerGeneratedMW ?? 0) > 0 && (
                  <div className="text-[9px] inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400">
                    <Flame className="w-2.5 h-2.5" /> Boilers: {power!.boilerGeneratedMW.toFixed(0)} MW
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-1 px-1 text-[11px]">
              <div className="flex justify-between">
                <span className="text-[var(--theme-text-muted)]">Net Balance:</span>
                <span
                  className={`font-mono font-bold ${
                    (power?.netAvgMW ?? 0) >= 0 ? 'text-emerald-500' : 'text-[var(--theme-primary)]'
                  }`}
                >
                  {(power?.netAvgMW ?? 0) >= 0 ? '+' : ''}
                  {(power?.netAvgMW ?? 0).toFixed(1)} MW
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--theme-text-muted)]">Power Shards Needed:</span>
                <span className="font-mono font-bold text-sky-600 dark:text-sky-400">
                  {power?.totalPowerShards ?? 0}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--theme-text-muted)]">Somersloops Needed:</span>
                <span className="font-mono font-bold text-fuchsia-600 dark:text-fuchsia-400">
                  {power?.totalSomersloops ?? 0}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--theme-text-muted)]">
                  {getProfileAwesomeSinkName(profile)} Points:
                </span>
                <span className="font-mono font-semibold">
                  {Math.round(solverResult?.sinkPointsPerMin ?? 0).toLocaleString()} pts/m
                </span>
              </div>
            </div>
          </div>
        )}

        {summaryTab === 'io' && (
          <div className="space-y-3">
            {/* Missing / Unmade Inputs */}
            {solverResult && solverResult.factoryIO.missingInputs.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] font-bold uppercase text-red-600 dark:text-red-400">
                  Missing / Starved Inputs
                </div>
                {solverResult.factoryIO.missingInputs.map((m) => {
                  const it = profile.items[m.itemId];
                  return (
                    <button
                      key={m.itemId}
                      type="button"
                      onClick={() => m.nodeIds[0] && selectNode(m.nodeIds[0])}
                      className="w-full flex items-center justify-between gap-2 rounded border border-red-500/40 bg-red-500/10 px-2 py-1 text-red-700 dark:text-red-300 cursor-pointer"
                    >
                      <span className="truncate">{it?.name ?? m.itemId}</span>
                      <span className="font-mono font-bold shrink-0">
                        -{snapRational(m.missingPerMin).formatted}
                        {formatItemRateUnit(it)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Raw Inputs */}
            <div className="space-y-1">
              <div className="text-[10px] font-bold uppercase text-[var(--theme-text-muted)]">
                Raw Inputs ({solverResult?.factoryIO.inputs.length ?? 0})
              </div>
              {!solverResult || solverResult.factoryIO.inputs.length === 0 ? (
                <div className="text-[11px] text-[var(--theme-text-muted)]">No active inputs.</div>
              ) : (
                solverResult.factoryIO.inputs.map((inp) => {
                  const it = profile.items[inp.itemId];
                  return (
                    <div
                      key={inp.itemId}
                      className="flex items-center justify-between gap-2 rounded border px-2 py-1"
                      style={{
                        backgroundColor: 'var(--theme-surface-alt)',
                        borderColor: 'var(--theme-border)',
                      }}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {it?.icon && (
                          <img src={it.icon} alt="" className="w-4 h-4 rounded object-contain shrink-0" />
                        )}
                        <span className="truncate">{it?.name ?? inp.itemId}</span>
                      </div>
                      <span className="font-mono font-semibold shrink-0">
                        {snapRational(inp.ratePerMin).formatted}
                        {formatItemRateUnit(it)}
                      </span>
                    </div>
                  );
                })
              )}
            </div>

            {/* Net Outputs */}
            <div className="space-y-1">
              <div className="text-[10px] font-bold uppercase text-[var(--theme-text-muted)]">
                Net Outputs ({solverResult?.factoryIO.outputs.length ?? 0})
              </div>
              {!solverResult || solverResult.factoryIO.outputs.length === 0 ? (
                <div className="text-[11px] text-[var(--theme-text-muted)]">No active outputs.</div>
              ) : (
                solverResult.factoryIO.outputs.map((out) => {
                  const it = profile.items[out.itemId];
                  return (
                    <div
                      key={out.itemId}
                      className="flex items-center justify-between gap-2 rounded border px-2 py-1"
                      style={{
                        backgroundColor: 'var(--theme-surface-alt)',
                        borderColor: 'var(--theme-border)',
                      }}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {it?.icon && (
                          <img src={it.icon} alt="" className="w-4 h-4 rounded object-contain shrink-0" />
                        )}
                        <span className="truncate">{it?.name ?? out.itemId}</span>
                      </div>
                      <span className="font-mono font-bold text-[var(--theme-primary)] shrink-0">
                        {snapRational(out.ratePerMin).formatted}
                        {formatItemRateUnit(it)}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {summaryTab === 'machines' && (
          <div className="space-y-1">
            {!solverResult || solverResult.machineSummary.length === 0 ? (
              <div className="text-[11px] text-[var(--theme-text-muted)]">
                Place buildings to view machine totals.
              </div>
            ) : (
              solverResult.machineSummary.map((entry) => {
                const mach = profile.machines[entry.machineId];
                return (
                  <div
                    key={entry.machineId}
                    className="flex items-center justify-between gap-2 rounded border px-2 py-1"
                    style={{
                      backgroundColor: 'var(--theme-surface-alt)',
                      borderColor: 'var(--theme-border)',
                    }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {mach?.icon && (
                        <img src={mach.icon} alt="" className="w-4 h-4 rounded object-contain shrink-0" />
                      )}
                      <span className="truncate">{mach?.name ?? entry.machineId}</span>
                    </div>
                    <span className="font-mono font-bold shrink-0">
                      {entry.buildCount}×
                      {Math.abs(entry.exactCount - entry.buildCount) > 0.01 && (
                        <span className="text-[10px] font-normal text-[var(--theme-text-muted)]">
                          {' '}
                          ({entry.exactCount})
                        </span>
                      )}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        )}

        {summaryTab === 'bom' && (
          <div className="space-y-1">
            {!solverResult || solverResult.bom.length === 0 ? (
              <div className="text-[11px] text-[var(--theme-text-muted)]">
                Place buildings to calculate construction BOM.
              </div>
            ) : (
              solverResult.bom.map((entry) => {
                const item = profile.items[entry.itemId];
                return (
                  <div
                    key={entry.itemId}
                    className="flex items-center justify-between gap-2 rounded border px-2 py-1"
                    style={{
                      backgroundColor: 'var(--theme-surface-alt)',
                      borderColor: 'var(--theme-border)',
                    }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {item?.icon && (
                        <img src={item.icon} alt="" className="w-4 h-4 rounded object-contain shrink-0" />
                      )}
                      <span className="truncate">{item?.name ?? entry.itemId}</span>
                    </div>
                    <span className="font-mono font-bold shrink-0">{entry.amount}</span>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
