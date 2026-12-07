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
 * Defaults match a 1440px window: the boxes area is about 1335px, a tile column 78.4px
 * (LandscapeGrid.astro: band card with a horizontal title row, 0.75rem padding, 0.5rem gaps).
 */
export function bandColumns(
  counts: number[],
  width = 16.9,
  { boxCost = 0.25, headCost = 0.6, min = 3 } = {},
): { rows: number; cols: number[] } {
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
  return { rows: best.rows, cols: best.cols };
}
