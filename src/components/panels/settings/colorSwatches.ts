export interface ColorSwatch {
  id: string;
  hex: string;
  label: string;
}

export const COLOR_SWATCHES: ColorSwatch[] = [
  { id: '', hex: '#94a3b8', label: 'Default' },
  { id: 'emerald', hex: '#10b981', label: 'Emerald' },
  { id: 'sky', hex: '#0ea5e9', label: 'Sky' },
  { id: 'amber', hex: '#f59e0b', label: 'Amber' },
  { id: 'violet', hex: '#8b5cf6', label: 'Violet' },
  { id: 'rose', hex: '#f43f5e', label: 'Rose' },
];
