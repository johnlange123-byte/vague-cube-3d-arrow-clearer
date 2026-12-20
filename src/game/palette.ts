export interface CeramicSwatch {
  readonly name: string;
  readonly bodyHex: string;
  readonly bevelHex: string;
  readonly arrowHex: string;
  readonly subtleMarkHex: string;
}

/**
 * Tactile glazed ceramic palette tuned for warm sunlit limestone (#F3EFE7).
 * Every arrowHex maintains strong contrast against its ceramic bodyHex so
 * launch arrows read cleanly from any camera angle on a 390px phone screen.
 */
export const CERAMIC_PALETTE: readonly CeramicSwatch[] = [
  {
    name: 'Terracotta',
    bodyHex: '#D16244',
    bevelHex: '#B84D31',
    arrowHex: '#FAF7F0',
    subtleMarkHex: 'rgba(250, 247, 240, 0.34)',
  },
  {
    name: 'Slate Teal',
    bodyHex: '#2F7D7B',
    bevelHex: '#226361',
    arrowHex: '#FAF7F0',
    subtleMarkHex: 'rgba(250, 247, 240, 0.34)',
  },
  {
    name: 'Ochre Amber',
    bodyHex: '#E0A33A',
    bevelHex: '#C28725',
    arrowHex: '#1D2129',
    subtleMarkHex: 'rgba(29, 33, 41, 0.28)',
  },
  {
    name: 'Cobalt',
    bodyHex: '#3B649B',
    bevelHex: '#2C4E7C',
    arrowHex: '#FAF7F0',
    subtleMarkHex: 'rgba(250, 247, 240, 0.34)',
  },
  {
    name: 'Porcelain Sage',
    bodyHex: '#6F946E',
    bevelHex: '#567956',
    arrowHex: '#FAF7F0',
    subtleMarkHex: 'rgba(250, 247, 240, 0.34)',
  },
  {
    name: 'Warm Sandstone',
    bodyHex: '#D8C7AE',
    bevelHex: '#BAA78C',
    arrowHex: '#1D2129',
    subtleMarkHex: 'rgba(29, 33, 41, 0.28)',
  },
] as const;

export const PALETTE_COUNT = CERAMIC_PALETTE.length;

export function getCeramicSwatch(colorIndex: number): CeramicSwatch {
  const safe = ((colorIndex % PALETTE_COUNT) + PALETTE_COUNT) % PALETTE_COUNT;
  return CERAMIC_PALETTE[safe]!;
}
