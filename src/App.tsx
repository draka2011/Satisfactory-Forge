import { useEffect } from 'react';
import { TopBar } from './components/TopBar';
import { PaletteSidebar } from './components/panels/PaletteSidebar';
import { LedgerDrawer } from './components/panels/LedgerDrawer';
import { FactoryCanvas } from './components/canvas/FactoryCanvas';
import { AutoExpandModal } from './components/wizard/AutoExpandModal';
import { useFactoryStore } from './store/factoryStore';

export function App() {
  const loadProfile = useFactoryStore((s) => s.loadProfile);
  const undo = useFactoryStore((s) => s.undo);
  const redo = useFactoryStore((s) => s.redo);
  const copySelection = useFactoryStore((s) => s.copySelection);
  const pasteClipboard = useFactoryStore((s) => s.pasteClipboard);
  const duplicateSelection = useFactoryStore((s) => s.duplicateSelection);
  const profileError = useFactoryStore((s) => s.profileError);

  useEffect(() => {
    void loadProfile('vanilla', true);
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
  }, [undo, redo, copySelection, pasteClipboard, duplicateSelection]);

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden">
      <TopBar />
      {profileError && (
        <div className="bg-red-600 text-white text-xs px-4 py-1.5 font-semibold">
          Profile Error: {profileError}
        </div>
      )}
      <main className="flex-1 flex min-h-0 overflow-hidden">
        <PaletteSidebar />
        <FactoryCanvas />
        <LedgerDrawer />
      </main>
      <AutoExpandModal />
    </div>
  );
}

export default App;
