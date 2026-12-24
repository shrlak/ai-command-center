// Where the floating strip can be on a display. A spot is a share of the way, 0 to 1, so it survives a change of resolution.
export const GAP = 6, NEAR = 72;
const between = (min, v, max) => Math.max(min, Math.min(v, max));

/** How far the middle of a strip of this size can go in an area. */
export function range(size, area) {
  const x = GAP + size.width / 2, y = GAP + size.height / 2;
  return { x: area.x + x, y: area.y + y, w: Math.max(1, area.width - x * 2), h: Math.max(1, area.height - y * 2) };
}
/** The middle of the strip in whole pixels. */
export const point = (spot, r) => ({ x: Math.round(r.x + spot.x * r.w), y: Math.round(r.y + spot.y * r.h) });
/** The spot after the pointer moved by dx and dy. It never leaves the screen. */
export const moved = (spot, r, dx, dy) => ({ x: between(0, spot.x + dx / r.w, 1), y: between(0, spot.y + dy / r.h, 1) });
/** Where it comes to rest: close to a side it goes to the edge, anywhere else it stays where it was let go. */
export const settled = (spot, r) => ({
  x: spot.x * r.w < NEAR ? 0 : (1 - spot.x) * r.w < NEAR ? 1 : spot.x,
  y: Math.abs(spot.y - .5) * r.h < 12 ? .5 : spot.y,
});
