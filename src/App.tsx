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
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (
        e.key.toLowerCase() === 'y' ||
        (e.key.toLowerCase() === 'z' && e.shiftKey)
      ) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo]);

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
