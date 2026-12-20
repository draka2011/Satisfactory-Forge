import { useEffect, useRef, useState } from 'react';
import { PanelRight, Redo2, Sparkles, Undo2 } from 'lucide-react';
import { useFactoryStore } from '../store/factoryStore';
import { formatActiveGameRulesBadge, isDefaultGameRules } from '../utils/gameRules';
import { usePwaInstall } from '../utils/pwa';
import {
  formatPlannerConstraintsBadge,
  isDefaultPlannerConstraints,
} from '../types/plannerConstraints';
import { DesktopTools } from './topbar/DesktopTools';
import { LogisticsTierSelectors } from './topbar/LogisticsTierSelectors';
import { MobileMenu } from './topbar/MobileMenu';
import { ProfileAndViewBar } from './topbar/ProfileAndViewBar';
import { useFactoryFileActions } from './topbar/useFactoryFileActions';

export function TopBar() {
  const pastLen = useFactoryStore((s) => s.past.length);
  const futureLen = useFactoryStore((s) => s.future.length);
  const selectedNodeIdsCount = useFactoryStore((s) => s.selectedNodeIds.length);
  const undo = useFactoryStore((s) => s.undo);
  const redo = useFactoryStore((s) => s.redo);
  const setWizardOpen = useFactoryStore((s) => s.setWizardOpen);
  const rightPaneOpen = useFactoryStore((s) => s.rightPaneOpen);
  const toggleRightPane = useFactoryStore((s) => s.toggleRightPane);
  const gameRules = useFactoryStore((s) => s.gameRules);
  const plannerConstraints = useFactoryStore((s) => s.plannerConstraints);
  const settingsRequest = useFactoryStore((s) => s.settingsRequest);

  const { fileInputRef, handleSave, handleLoadFile, openFilePicker } = useFactoryFileActions();
  const settingsRef = useRef<HTMLDivElement | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showElevatorPhases, setShowElevatorPhases] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { canInstall, promptInstall } = usePwaInstall();

  useEffect(() => {
    if (!settingsRequest) return;
    const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 1024;
    if (isDesktop) {
      setSettingsOpen(true);
      setMobileMenuOpen(false);
    } else {
      setMobileMenuOpen(true);
      setSettingsOpen(false);
    }
  }, [settingsRequest]);

  const gameRulesBadge = formatActiveGameRulesBadge(gameRules);
  const constraintsBadge = formatPlannerConstraintsBadge(plannerConstraints);
  const rulesBadge =
    [gameRulesBadge, constraintsBadge].filter((b): b is string => Boolean(b)).join(' · ') || null;
  const hasCustomConstraints = !isDefaultPlannerConstraints(plannerConstraints);
  const hasCustomRules = !isDefaultGameRules(gameRules) || hasCustomConstraints;

  useEffect(() => {
    if (!settingsOpen && !mobileMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (settingsOpen && settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
      if (
        mobileMenuOpen &&
        mobileMenuRef.current &&
        !mobileMenuRef.current.contains(e.target as Node)
      ) {
        setMobileMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSettingsOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [settingsOpen, mobileMenuOpen]);

  const toggleElevatorPhases = () => setShowElevatorPhases((v) => !v);

  return (
    <header
      className="min-h-13 shrink-0 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-2 sm:px-3 lg:px-4 py-1.5 border-b select-none relative z-40"
      style={{
        backgroundColor: 'var(--theme-surface)',
        borderColor: 'var(--theme-border)',
        color: 'var(--theme-text)',
      }}
    >
      {/* Left: Catalog Toggle, Brand, Profile Switcher, and ALWAYS-VISIBLE Flow | Layout Switcher */}
      <ProfileAndViewBar />

      {/* Center: Logistics Tier Selectors (visible on xl+; also in Settings popover on lg, Layout toolbar, and tablet More menu) */}
      <LogisticsTierSelectors />

      {/* Right: Primary Action + Desktop Tools / Tablet-Mobile Overflow Menu + Right Inspector Toggle */}
      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setWizardOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-md px-2.5 sm:px-3 py-1.5 text-xs font-bold text-white shadow hover:brightness-110 transition cursor-pointer"
          style={{ backgroundColor: 'var(--theme-primary)' }}
          title="Auto-Expand Production Chain Wizard"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Auto-Expand</span>
        </button>

        {/* Undo / Redo on sm+ */}
        <button
          type="button"
          disabled={pastLen === 0}
          onClick={undo}
          className="hidden sm:inline-flex p-2 lg:p-1.5 rounded-md border border-transparent hover:border-[var(--theme-border)] disabled:opacity-35 cursor-pointer"
          title="Undo"
          aria-label="Undo"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={futureLen === 0}
          onClick={redo}
          className="hidden sm:inline-flex p-2 lg:p-1.5 rounded-md border border-transparent hover:border-[var(--theme-border)] disabled:opacity-35 cursor-pointer"
          title="Redo"
          aria-label="Redo"
        >
          <Redo2 className="w-4 h-4" />
        </button>

        {/* Desktop-only Inline Tools (lg+) */}
        <DesktopTools
          onSave={handleSave}
          onLoadClick={openFilePicker}
          canInstall={canInstall}
          promptInstall={promptInstall}
          settingsRef={settingsRef}
          settingsOpen={settingsOpen}
          setSettingsOpen={setSettingsOpen}
          hasCustomRules={hasCustomRules}
          rulesBadge={rulesBadge}
          showElevatorPhases={showElevatorPhases}
          onToggleElevatorPhases={toggleElevatorPhases}
        />

        {/* Tablet & Mobile Overflow Tools Menu (< lg) */}
        <MobileMenu
          containerRef={mobileMenuRef}
          open={mobileMenuOpen}
          setOpen={setMobileMenuOpen}
          onCloseSettings={() => setSettingsOpen(false)}
          onSave={handleSave}
          onLoadClick={openFilePicker}
          canInstall={canInstall}
          promptInstall={promptInstall}
          hasCustomRules={hasCustomRules}
          rulesBadge={rulesBadge}
          showElevatorPhases={showElevatorPhases}
          onToggleElevatorPhases={toggleElevatorPhases}
        />

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,.sfmd,application/json,text/plain"
          onChange={handleLoadFile}
          className="hidden"
        />

        <button
          type="button"
          onClick={toggleRightPane}
          className="relative p-2 lg:p-1.5 rounded-md border transition cursor-pointer shrink-0"
          style={{
            backgroundColor: rightPaneOpen ? 'var(--theme-surface-alt)' : 'transparent',
            borderColor: rightPaneOpen ? 'var(--theme-border)' : 'transparent',
            color: rightPaneOpen ? 'var(--theme-primary)' : 'var(--theme-text-muted)',
          }}
          title={rightPaneOpen ? 'Collapse Right Inspector Pane (])' : 'Expand Right Inspector Pane (])'}
          aria-label="Toggle Right Inspector Pane"
        >
          <PanelRight className="w-4 h-4" />
          {!rightPaneOpen && selectedNodeIdsCount > 0 && (
            <span
              className="absolute top-1 right-1 w-2 h-2 rounded-full"
              style={{ backgroundColor: 'var(--theme-primary)' }}
            />
          )}
        </button>
      </div>
    </header>
  );
}
