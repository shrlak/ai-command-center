// The smallest screen that can tell what a text program shows in the end: it takes everything the program has written and gives back what stands in each cell.
// Every character takes one cell here, also the ones that are twice as wide. A program says itself in which column the next word starts, so only gaps get wider.
const letters = new Intl.Segmenter('en', { granularity: 'grapheme' });
const CODE = /\x1b(?:\[([?<>=]?)([\d;:]*)[ -/]*([@-~])|\][^\x07\x1b]*(?:\x07|\x1b\\)|[PX^_][^\x1b]*\x1b\\|[ -/]+[0-~]|[0-Z\\-~])/y, TEXT = /[^\x00-\x1f\x7f]+/y;
const UNSEEN = /^[\p{Mn}\p{Me}\p{Cf}]+$/u;

export function screenOf(out, cols, rows) {
  let grid = Array.from({ length: rows }, () => []), x = 0, y = 0;
  const row = (n) => Math.max(0, Math.min(rows - 1, n)), col = (n) => Math.max(0, Math.min(cols - 1, n));
  const wipe = (r, from, to) => { for (let i = from; i < Math.min(to, r.length); i++) r[i] = ' '; };
  const down = () => { if (y < rows - 1) y++; else { grid.shift(); grid.push([]); } };
  for (let i = 0; i < out.length;) {
    const c = out[i];
    if (c === '\x1b') {
      CODE.lastIndex = i;
      const m = CODE.exec(out);
      if (!m) { if (out.length - i < 4000) break; i++; continue; } // the rest of it hasn't arrived yet
      i += m[0].length;
      if (!m[3] || m[1]) continue;
      const n = m[2].split(/[;:]/).map(Number), by = n[0] || 1;
      switch (m[3]) {
        case 'A': y = row(y - by); break;
        case 'B': y = row(y + by); break;
        case 'C': x = col(x + by); break;
        case 'D': x = col(x - by); break;
        case 'E': y = row(y + by); x = 0; break;
        case 'F': y = row(y - by); x = 0; break;
        case 'G': x = col(by - 1); break;
        case 'd': y = row(by - 1); break;
        case 'H': case 'f': y = row(by - 1); x = col((n[1] || 1) - 1); break;
        case 'K': wipe(grid[y], n[0] === 0 ? x : 0, n[0] === 1 ? x + 1 : cols); break;
        case 'J':
          if (n[0] === 0) { wipe(grid[y], x, cols); for (let r = y + 1; r < rows; r++) grid[r] = []; } else if (n[0] === 1) { wipe(grid[y], 0, x + 1); for (let r = 0; r < y; r++) grid[r] = []; } else grid = grid.map(() => []);
      }
    } else if (c < ' ' || c === '\x7f') {
      if (c === '\n') down(); else if (c === '\r') x = 0; else if (c === '\b') x = col(x - 1); else if (c === '\t') x = col((x >> 3) * 8 + 8);
      i++;
    } else {
      TEXT.lastIndex = i;
      const [text] = TEXT.exec(out);
      for (const { segment } of letters.segment(text)) if (!UNSEEN.test(segment) && x < cols) grid[y][x++] = segment;
      i += text.length;
    }
  }
  return grid.map((r) => Array.from(r, (cell) => cell ?? ' '));
}
