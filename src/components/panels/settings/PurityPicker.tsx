import { PURITY_MULTIPLIER, type ResourceNodePurity } from '../../../types/graph';

const PURITY_OPTIONS: Array<{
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

export interface PurityPickerProps {
  purity: ResourceNodePurity;
  onChange: (purity: ResourceNodePurity) => void;
}

export function PurityPicker({ purity, onChange }: PurityPickerProps) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-[var(--theme-text-muted)]">
        <span>Resource Node Purity</span>
        <span className="font-mono font-bold text-[var(--theme-text)]">
          {PURITY_MULTIPLIER[purity]}×
        </span>
      </div>
      <div className="grid grid-cols-3 gap-1">
        {PURITY_OPTIONS.map((opt) => {
          const isAct = purity === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChange(opt.id)}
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
}
