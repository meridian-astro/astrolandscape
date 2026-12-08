/**
 * Map layout: how many tiles wide each subcategory box in a band starts out.
 *
 * Boxes sit side by side and wrap onto more lines when the band runs out of width (flex-wrap),
 * and the boxes on one line share its height. A box is never narrower than `min` tiles, so its
 * title stays readable and a box of one or two projects never becomes a thin column; otherwise
 * a box `rows` tiles tall is ceil(n / rows) tiles wide. `bandColumns` tries every `rows` and
 * keeps the one with the shortest band: one line of short boxes beats tall boxes, and two
 * lines beat one line of towers. Widths count in tile widths: a line holds `width`, each box
 * costs `boxCost` extra (padding, border, gap), and each line of boxes costs `headCost` tile
 * heights for its titles. Ties go to fewer lines, then fewer rows.
 * Defaults match a 1440px window. Measured in Chrome with a 15px scrollbar (the worst case;
 * overlay scrollbars leave more room): the boxes area is 1335px and a tile column 78.4px, so a
 * line really holds (1335 + 8) / 78.4 = 17.13 tile widths. 16.9 keeps a safety margin, since
 * a box really costs 21.2px (0.27 tiles), a little over `boxCost`. LandscapeGrid.astro passes
 * 11.5 below 1440px; at 1024px the area is 923px, which holds 11.87.
 * Re-measure both if the band, box or tile padding, gaps or sizes change.
 */
export function bandColumns(
  counts: number[],
  width = 16.9,
  opts: { boxCost?: number; headCost?: number; min?: number } = {},
): { rows: number; cols: number[] } {
  const { rows, cols } = bandLayout(counts, width, opts);
  return { rows, cols };
}

/** bandColumns() plus the height of the boxes area, in tile heights (box titles included). */
export function bandLayout(
  counts: number[],
  width = 16.9,
  { boxCost = 0.25, headCost = 0.6, min = 3 } = {},
): { rows: number; cols: number[]; height: number } {
  const most = Math.max(1, ...counts);
  const widest = Math.max(1, Math.floor(width - boxCost));
  let best = { rows: 1, cols: counts.map(() => min), height: Infinity, lines: Infinity };
  for (let rows = 1; rows <= most; rows++) {
    const cols = counts.map((n) => Math.min(widest, Math.max(min, Math.ceil(n / rows))));
    // Greedy packing, the same as flex-wrap.
    let height = 0;
    let lines = 0;
    let used = Infinity;
    let tallest = 0;
    counts.forEach((n, i) => {
      const w = cols[i] + boxCost;
      if (used + w > width) {
        height += lines ? tallest + headCost : 0;
        lines++;
        used = 0;
        tallest = 0;
      }
      used += w;
      tallest = Math.max(tallest, Math.ceil(n / cols[i]));
    });
    height += lines ? tallest + headCost : 0;
    if (height < best.height - 1e-9 || (Math.abs(height - best.height) < 1e-9 && lines < best.lines)) {
      best = { rows, cols, height, lines };
    }
  }
  return { rows: best.rows, cols: best.cols, height: counts.length ? best.height : 0 };
}

/**
 * Wide screens: which category bands share a line of the map, and how wide each is.
 *
 * The map is a 12-column grid. Walking the bands in stack order (never reordered), each line
 * holds one band (span 12) or two neighbours split 4/8 … 8/4. A small dynamic program picks
 * the lines and splits that make the map shortest: a line costs its taller band plus `lineCost`
 * (the band title row, padding and the gap to the next line), so a pair also saves one title
 * row. One band alone on a line is always an option, so pairing never makes the map taller.
 * Boxes inside each band are then laid out by bandColumns() for that band's real width.
 *
 * Widths are in px of the map element (`mapPx`); `tilesFor` turns a band's width into the
 * tile widths its boxes line holds (see the measurements in bandColumns' comment).
 */
export interface BandPlacement {
  span: number;
  cols: number[];
}

const GRID = 12;
const MAP_GAP = 16; // .map gap, 1rem
const BAND_INSET = 26; // band border 2px + .boxes side padding 2 × 0.75rem
const BOX_GAP = 8; // .boxes gap, 0.5rem
const TILE_COL = 78.4; // tile 4.75rem + gap 0.15rem
const MARGIN = 0.23; // safety margin, the same as 17.13 → 16.9 at 1440px

/** Width in px of a band spanning `span` of the 12 grid columns. */
export const spanPx = (mapPx: number, span: number) => ((mapPx - (GRID - 1) * MAP_GAP) * span) / GRID + (span - 1) * MAP_GAP;
/** Tile widths one line of boxes holds in a band `bandPx` wide. */
export const tilesFor = (bandPx: number) => (bandPx - BAND_INSET + BOX_GAP) / TILE_COL - MARGIN;

export function mapLines(bands: number[][], mapPx: number, { lineCost = 1.1, minSpan = 4 } = {}): BandPlacement[] {
  const lay = (counts: number[], span: number) => bandLayout(counts, tilesFor(spanPx(mapPx, span)));
  // best[i]: shortest map for bands i…end; pick[i]: the span of band i on its line (12 = alone).
  const best: number[] = Array(bands.length + 1).fill(0);
  const pick: number[] = Array(bands.length).fill(GRID);
  for (let i = bands.length - 1; i >= 0; i--) {
    best[i] = lay(bands[i], GRID).height + lineCost + best[i + 1];
    if (i + 1 >= bands.length) continue;
    for (let s = minSpan; s <= GRID - minSpan; s++) {
      const h = Math.max(lay(bands[i], s).height, lay(bands[i + 1], GRID - s).height) + lineCost + best[i + 2];
      if (h < best[i] - 1e-9) {
        best[i] = h;
        pick[i] = s;
      }
    }
  }
  const out: BandPlacement[] = [];
  for (let i = 0; i < bands.length; ) {
    const s = pick[i];
    out.push({ span: s, cols: lay(bands[i], s).cols });
    if (s === GRID) {
      i++;
    } else {
      out.push({ span: GRID - s, cols: lay(bands[i + 1], GRID - s).cols });
      i += 2;
    }
  }
  return out;
}
