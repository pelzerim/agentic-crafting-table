/** Pixel sprites of the Advent items (ADVENT-G6): rows of letters, each letter a colour token, laid into a grid of tree
 * pixels and drawn as one SVG path per colour. */
export type Token = `--act-${string}`;
export type Palette = Readonly<Record<string, Token>>;

export class PixelGrid {
  readonly width: number;
  readonly height: number;
  private readonly cells: (Token | undefined)[];
  constructor(width: number, height: number) {
    this.width = width; this.height = height; this.cells = Array.from({ length: width * height }, () => undefined);
  }
  get(x: number, y: number): Token | undefined { return this.inside(x, y) ? this.cells[y * this.width + x] : undefined; }
  set(x: number, y: number, token: Token) { if (this.inside(x, y)) this.cells[y * this.width + x] = token; }
  inside(x: number, y: number) { return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < this.width && y < this.height; }
  /** Lays sprite rows at (x, y); a `.` or a letter missing from the palette leaves the pixel as it was. */
  draw(rows: readonly string[], palette: Palette, x = 0, y = 0) {
    rows.forEach((row, dy) => [...row].forEach((letter, dx) => { const token = palette[letter]; if (token) this.set(x + dx, y + dy, token); }));
    return this;
  }
  /** A one-pixel outline in `token` on every empty pixel beside a lit one, so a sprite reads on both themes. */
  outline(token: Token) {
    const edge: [number, number][] = [];
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++)
      if (!this.get(x, y) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => this.get(x + dx, y + dy))) edge.push([x, y]);
    for (const [x, y] of edge) this.set(x, y, token);
    return this;
  }
  /** One path per colour, a run of equal pixels in a row at a time, in grid pixels. */
  paths(): { token: Token; d: string }[] {
    const paths = new Map<Token, string>();
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width;) {
      const token = this.get(x, y);
      if (!token) { x++; continue; }
      let end = x + 1;
      while (end < this.width && this.get(end, y) === token) end++;
      paths.set(token, `${paths.get(token) ?? ''}M${x} ${y}h${end - x}v1h-${end - x}z`);
      x = end;
    }
    return [...paths].map(([token, d]) => ({ token, d }));
  }
}

export const mirroredRows = (rows: readonly string[]) => rows.map(row => [...row].reverse().join(''));
const SVG = 'http://www.w3.org/2000/svg';
/** An SVG of the grid at `scale` screen pixels a grid pixel, crisp, hidden from assistive technology. */
export function gridSvg(document: Document, grid: PixelGrid, scale: number, className = '') {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${grid.width} ${grid.height}`);
  svg.setAttribute('width', String(grid.width * scale)); svg.setAttribute('height', String(grid.height * scale));
  svg.setAttribute('shape-rendering', 'crispEdges'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
  if (className) svg.setAttribute('class', className);
  for (const { token, d } of grid.paths()) svg.append(svgPath(document, d, token));
  return svg;
}
export function svgPath(document: Document, d: string, token: Token) {
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', d); path.setAttribute('style', `fill:var(${token})`);
  return path;
}
export const svgElement = <K extends keyof SVGElementTagNameMap>(document: Document, tag: K) => document.createElementNS(SVG, tag);
