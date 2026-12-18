import { useEffect } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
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
  const toggleLeftPane = useFactoryStore((s) => s.toggleLeftPane);
  const toggleRightPane = useFactoryStore((s) => s.toggleRightPane);
  const selectedNodeIdsCount = useFactoryStore((s) => s.selectedNodeIds.length);
  const activeView = useFactoryStore((s) => s.activeView);
  const profileError = useFactoryStore((s) => s.profileError);

  useEffect(() => {
    void loadProfile(useFactoryStore.getState().profileId, true);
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
    <div className="h-screen w-screen flex flex-col overflow-hidden">
      <TopBar />
      {profileError && (
        <div className="bg-red-600 text-white text-xs px-4 py-1.5 font-semibold">
          Profile Error: {profileError}
        </div>
      )}
      <main className="relative flex-1 flex min-h-0 overflow-hidden">
        <PaletteSidebar />
        {!leftPaneOpen && (
          <button
            type="button"
            onClick={toggleLeftPane}
            className="absolute left-0 top-1/2 -translate-y-1/2 z-30 flex items-center justify-center w-6 h-16 rounded-r-lg border border-l-0 shadow-md hover:w-7 transition-all cursor-pointer"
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
          <button
            type="button"
            onClick={toggleRightPane}
            className="absolute right-0 top-1/2 -translate-y-1/2 z-30 flex flex-col items-center justify-center gap-1 w-6 h-16 rounded-l-lg border border-r-0 shadow-md hover:w-7 transition-all cursor-pointer"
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
        )}
        <LedgerDrawer />
      </main>
      <AutoExpandModal />
    </div>
  );
}

export default App;
