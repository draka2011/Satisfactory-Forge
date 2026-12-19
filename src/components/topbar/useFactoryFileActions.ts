import { useRef } from 'react';
import type React from 'react';
import type { SavedFactoryDocument } from '../../types/graph';
import { useFactoryStore } from '../../store/factoryStore';
import { isSfmdDocument } from '../../utils/sfmdImporter';

/**
 * Save (JSON download) and Load (.json / Satisfactory Modeler .sfmd) actions
 * shared by the desktop toolbar and the tablet/mobile overflow menu.
 */
export function useFactoryFileActions() {
  const exportDocument = useFactoryStore((s) => s.exportDocument);
  const importDocument = useFactoryStore((s) => s.importDocument);
  const importSfmdDocument = useFactoryStore((s) => s.importSfmdDocument);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSave = () => {
    const doc = exportDocument();
    const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `satisfactory_forge_${doc.profileId}_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLoadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      if (isSfmdDocument(parsed)) {
        const res = importSfmdDocument(parsed, file.name);
        if (res.warnings.length > 0) {
          alert(
            `Imported ${res.importedNodeCount} nodes & ${res.importedEdgeCount} connections from Satisfactory Modeler (.sfmd).\n\nNotes:\n• ${res.warnings.join('\n• ')}`
          );
        }
      } else {
        await importDocument(parsed as SavedFactoryDocument);
      }
    } catch (err) {
      alert(`Failed to load factory file: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const openFilePicker = () => fileInputRef.current?.click();

  return { fileInputRef, handleSave, handleLoadFile, openFilePicker };
}
