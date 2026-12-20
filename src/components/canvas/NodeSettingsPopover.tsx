import { useEffect } from 'react';
import { BuildingSettingsContent } from '../panels/BuildingSettingsContent';

export interface NodeSettingsPopoverContext {
  nodeId: string;
  screenPosition: { x: number; y: number };
}

interface NodeSettingsPopoverProps {
  context: NodeSettingsPopoverContext;
  onClose: () => void;
}

export function NodeSettingsPopover({ context, onClose }: NodeSettingsPopoverProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      data-testid="node-settings-popover"
      data-canvas-overlay="true"
      data-layout-ui="true"
      className="absolute z-40 w-84 max-w-[calc(100vw-24px)] max-h-[min(560px,calc(100dvh-110px))] overflow-y-auto rounded-xl border shadow-2xl"
      style={{
        left: context.screenPosition.x,
        top: context.screenPosition.y,
        backgroundColor: 'var(--theme-surface)',
        borderColor: 'var(--theme-primary)',
        color: 'var(--theme-text)',
      }}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <BuildingSettingsContent nodeId={context.nodeId} onClose={onClose} inPopover />
    </div>
  );
}
