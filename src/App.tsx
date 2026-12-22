import { useEffect } from 'react';
import { ChevronLeft, ChevronRight, Sliders } from 'lucide-react';
import {
  isInGameMod,
  notifyCloseCodex,
  subscribeInGameCommands,
} from './bridge/inGameBridge';
import { TopBar } from './components/TopBar';
import { PaletteSidebar } from './components/panels/PaletteSidebar';
import { LedgerDrawer } from './components/panels/LedgerDrawer';
import { FactoryCanvas } from './components/canvas/FactoryCanvas';
import { FactoryLayoutView } from './components/layout/FactoryLayoutView';
import { AutoExpandModal } from './components/wizard/AutoExpandModal';
import { useFactoryStore } from './store/factoryStore';

export function App() {
  const loadProfile = useFactoryStore((s) => s.loadProfile);
  const undo = useFactoryStore((s) => s.undo);
  const redo = useFactoryStore((s) => s.redo);
  const copySelection = useFactoryStore((s) => s.copySelection);
  const pasteClipboard = useFactoryStore((s) => s.pasteClipboard);
  const duplicateSelection = useFactoryStore((s) => s.duplicateSelection);
  const leftPaneOpen = useFactoryStore((s) => s.leftPaneOpen);
  const rightPaneOpen = useFactoryStore((s) => s.rightPaneOpen);
  const setLeftPaneOpen = useFactoryStore((s) => s.setLeftPaneOpen);
  const setRightPaneOpen = useFactoryStore((s) => s.setRightPaneOpen);
  const toggleLeftPane = useFactoryStore((s) => s.toggleLeftPane);
  const toggleRightPane = useFactoryStore((s) => s.toggleRightPane);
  const selectedNodeIdsCount = useFactoryStore((s) => s.selectedNodeIds.length);
  const activeView = useFactoryStore((s) => s.activeView);
  const profileError = useFactoryStore((s) => s.profileError);

  useEffect(() => {
    void loadProfile(useFactoryStore.getState().profileId, true);
  }, [loadProfile]);

  useEffect(() => {
    return subscribeInGameCommands((cmd) => {
      if (cmd.type === 'refresh_profile') {
        void loadProfile('live', false);
      } else if (cmd.type === 'plan_item') {
        useFactoryStore.getState().setWizardOpen(true);
      }
    });
  }, [loadProfile]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod && !e.altKey && e.key === 'Escape' && isInGameMod()) {
        const state = useFactoryStore.getState();
        const hasOpenPopover = Boolean(
          document.querySelector('[data-testid="node-settings-popover"], [data-testid="settings-popover"]')
        );
        if (!state.wizardOpen && !hasOpenPopover) {
          e.preventDefault();
          notifyCloseCodex();
          return;
        }
      }
      if (!mod && !e.altKey) {
        if (e.key === '[') {
          e.preventDefault();
          toggleLeftPane();
          return;
        }
        if (e.key === ']') {
          e.preventDefault();
          toggleRightPane();
          return;
        }
      }
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        redo();
      } else if (key === 'c') {
        e.preventDefault();
        copySelection();
      } else if (key === 'v') {
        e.preventDefault();
        pasteClipboard();
      } else if (key === 'd') {
        e.preventDefault();
        duplicateSelection();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo, copySelection, pasteClipboard, duplicateSelection, toggleLeftPane, toggleRightPane]);

  return (
    <div className="h-dvh w-screen flex flex-col overflow-hidden">
      <TopBar />
      {profileError && (
        <div className="bg-red-600 text-white text-xs px-4 py-1.5 font-semibold">
          Profile Error: {profileError}
        </div>
      )}
      <main className="relative z-0 flex-1 flex min-h-0 overflow-hidden">
        {/* Tap-outside backdrop for tablet/mobile slide-over drawers */}
        {(leftPaneOpen || rightPaneOpen) && (
          <div
            className="lg:hidden absolute inset-0 z-30 bg-black/45 backdrop-blur-[1px]"
            onClick={() => {
              setLeftPaneOpen(false);
              setRightPaneOpen(false);
            }}
            aria-hidden="true"
          />
        )}

        <PaletteSidebar />
        {!leftPaneOpen && (
          <button
            type="button"
            onClick={toggleLeftPane}
            className="hidden lg:flex absolute left-0 top-1/2 -translate-y-1/2 z-30 items-center justify-center w-6 h-16 rounded-r-lg border border-l-0 shadow-md hover:w-7 transition-all cursor-pointer"
            style={{
              backgroundColor: 'var(--theme-surface)',
              borderColor: 'var(--theme-border)',
              color: 'var(--theme-text-muted)',
            }}
            title="Expand Left Catalog Pane ([)"
            aria-label="Expand Left Catalog Pane"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        )}
        {activeView === 'layout' ? <FactoryLayoutView /> : <FactoryCanvas />}
        {!rightPaneOpen && (
          <>
            <button
              type="button"
              onClick={toggleRightPane}
              className="hidden lg:flex absolute right-0 top-1/2 -translate-y-1/2 z-30 flex-col items-center justify-center gap-1 w-6 h-16 rounded-l-lg border border-r-0 shadow-md hover:w-7 transition-all cursor-pointer"
              style={{
                backgroundColor: 'var(--theme-surface)',
                borderColor: 'var(--theme-border)',
                color: 'var(--theme-text-muted)',
              }}
              title="Expand Right Inspector Pane (])"
              aria-label="Expand Right Inspector Pane"
            >
              <ChevronLeft className="w-4 h-4" />
              {selectedNodeIdsCount > 0 && (
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: 'var(--theme-primary)' }}
                  title={`${selectedNodeIdsCount} building${selectedNodeIdsCount > 1 ? 's' : ''} selected`}
                />
              )}
            </button>

            {/* Touch-friendly floating Inspector button on tablet/mobile when a building is selected */}
            {selectedNodeIdsCount > 0 && (
              <button
                type="button"
                onClick={() => setRightPaneOpen(true)}
                className="lg:hidden absolute bottom-16 right-3 z-25 inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-bold text-white shadow-xl cursor-pointer active:scale-95 transition"
                style={{ backgroundColor: 'var(--theme-primary)' }}
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>
                  Edit {selectedNodeIdsCount > 1 ? `${selectedNodeIdsCount} Buildings` : 'Building'}
                </span>
              </button>
            )}
          </>
        )}
        <LedgerDrawer />
      </main>
      <AutoExpandModal />
    </div>
  );
}

export default App;
