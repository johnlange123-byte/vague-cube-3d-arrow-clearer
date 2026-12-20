export interface EnamelSwatch {
  readonly name: string;
  readonly bodyHex: string;
  readonly emissiveHintHex: string;
}

/**
 * Seven high-contrast tactile enamel colors calibrated against the warm alabaster
 * cube core (#FAF8F4) and sunlit limestone stage (#F3EFE7).
 * Assigned via surface graph coloring so tangled adjacent arrows never visually merge.
 */
export const ENAMEL_PALETTE: readonly EnamelSwatch[] = [
  {
    name: 'Cobalt',
    bodyHex: '#2E5FA1',
    emissiveHintHex: '#4E82C8',
  },
  {
    name: 'Terracotta',
    bodyHex: '#C95238',
    emissiveHintHex: '#E87358',
  },
  {
    name: 'Emerald Teal',
    bodyHex: '#1E7C6D',
    emissiveHintHex: '#35A391',
  },
  {
    name: 'Ochre Gold',
    bodyHex: '#D89624',
    emissiveHintHex: '#F0B243',
  },
  {
    name: 'Plum Berry',
    bodyHex: '#7E427A',
    emissiveHintHex: '#A55FA0',
  },
  {
    name: 'Slate Ink',
    bodyHex: '#343C4A',
    emissiveHintHex: '#59657B',
  },
  {
    name: 'Coral Rose',
    bodyHex: '#D9686C',
    emissiveHintHex: '#F0888C',
  },
] as const;

export const PALETTE_COUNT = ENAMEL_PALETTE.length;

export const CLASH_CRIMSON_HEX = '#D92B2B';
export const CUBE_CORE_BASE_HEX = '#FAF8F4';
export const CUBE_CORE_WELL_HEX = '#F3EFE6';
export const CUBE_CORE_GRID_HEX = '#DCD4C5';

export function getEnamelSwatch(colorIndex: number): EnamelSwatch {
  const safe = ((colorIndex % PALETTE_COUNT) + PALETTE_COUNT) % PALETTE_COUNT;
  return ENAMEL_PALETTE[safe]!;
}
