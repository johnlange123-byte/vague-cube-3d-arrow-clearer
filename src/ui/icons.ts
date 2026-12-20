/**
 * Single consistent inline SVG icon set (stroke 1.75, 24x24 viewBox, zero emojis).
 */
export type IconName =
  | 'undo'
  | 'hint'
  | 'recenter'
  | 'stages'
  | 'reset'
  | 'hapticsOn'
  | 'hapticsOff'
  | 'check'
  | 'close'
  | 'arrowRight'
  | 'infinity';

const SVG_NS = 'http://www.w3.org/2000/svg';

interface PathSpec {
  readonly tag: 'path' | 'circle' | 'rect' | 'polyline' | 'line';
  readonly attrs: Readonly<Record<string, string>>;
}

const ICON_PATHS: Record<IconName, readonly PathSpec[]> = {
  undo: [
    { tag: 'path', attrs: { d: 'M9 14L4 9l5-5' } },
    { tag: 'path', attrs: { d: 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11' } },
  ],
  hint: [
    { tag: 'path', attrs: { d: 'M9 18h6' } },
    { tag: 'path', attrs: { d: 'M10 22h4' } },
    {
      tag: 'path',
      attrs: {
        d: 'M12 2a7 7 0 0 0-4 12.74c.64.45 1 1.18 1 1.96V17h6v-.3c0-.78.36-1.51 1-1.96A7 7 0 0 0 12 2z',
      },
    },
  ],
  recenter: [
    { tag: 'circle', attrs: { cx: '12', cy: '12', r: '3' } },
    { tag: 'path', attrs: { d: 'M12 2v4' } },
    { tag: 'path', attrs: { d: 'M12 18v4' } },
    { tag: 'path', attrs: { d: 'M2 12h4' } },
    { tag: 'path', attrs: { d: 'M18 12h4' } },
  ],
  stages: [
    { tag: 'rect', attrs: { x: '3', y: '3', width: '7', height: '7', rx: '1.5' } },
    { tag: 'rect', attrs: { x: '14', y: '3', width: '7', height: '7', rx: '1.5' } },
    { tag: 'rect', attrs: { x: '3', y: '14', width: '7', height: '7', rx: '1.5' } },
    { tag: 'rect', attrs: { x: '14', y: '14', width: '7', height: '7', rx: '1.5' } },
  ],
  reset: [
    { tag: 'path', attrs: { d: 'M3 12a9 9 0 1 0 3-6.7L3 8' } },
    { tag: 'path', attrs: { d: 'M3 3v5h5' } },
  ],
  hapticsOn: [
    { tag: 'rect', attrs: { x: '7', y: '4', width: '10', height: '16', rx: '2' } },
    { tag: 'path', attrs: { d: 'M3 9v6' } },
    { tag: 'path', attrs: { d: 'M21 9v6' } },
  ],
  hapticsOff: [
    { tag: 'rect', attrs: { x: '7', y: '4', width: '10', height: '16', rx: '2' } },
    { tag: 'line', attrs: { x1: '3', y1: '3', x2: '21', y2: '21' } },
  ],
  check: [{ tag: 'polyline', attrs: { points: '5 13 9.5 17.5 19 7' } }],
  close: [
    { tag: 'line', attrs: { x1: '6', y1: '6', x2: '18', y2: '18' } },
    { tag: 'line', attrs: { x1: '18', y1: '6', x2: '6', y2: '18' } },
  ],
  arrowRight: [
    { tag: 'line', attrs: { x1: '5', y1: '12', x2: '19', y2: '12' } },
    { tag: 'polyline', attrs: { points: '13 6 19 12 13 18' } },
  ],
  infinity: [
    {
      tag: 'path',
      attrs: {
        d: 'M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8z',
      },
    },
  ],
};

export function createIcon(name: IconName, size = 18): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  for (const spec of ICON_PATHS[name]) {
    const el = document.createElementNS(SVG_NS, spec.tag);
    for (const [k, v] of Object.entries(spec.attrs)) {
      el.setAttribute(k, v);
    }
    svg.appendChild(el);
  }
  return svg;
}
