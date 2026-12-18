import { useEffect } from 'react';
import { TopBar } from './components/TopBar';
import { PaletteSidebar } from './components/panels/PaletteSidebar';
import { LedgerDrawer } from './components/panels/LedgerDrawer';
import { FactoryCanvas } from './components/canvas/FactoryCanvas';
import { AutoExpandModal } from './components/wizard/AutoExpandModal';
import { useFactoryStore } from './store/factoryStore';

export function App() {
  const loadProfile = useFactoryStore((s) => s.loadProfile);
  const profileError = useFactoryStore((s) => s.profileError);

  useEffect(() => {
    void loadProfile('vanilla', true);
  }, [loadProfile]);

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
