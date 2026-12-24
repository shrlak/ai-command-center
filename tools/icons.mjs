// Renders the app icon and the menu bar image, and writes every size macOS wants. No dependencies: node tools/icons.mjs
// The icon is lit like a small object: a slab of black glass, three glowing tubes (one per AI) and a message bubble of milky glass.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT = process.env.ICON_OUT || path.join(import.meta.dirname, '..', 'assets');
const { abs, atan2, cos, exp, floor, hypot, max, min, PI, sin, sqrt } = Math;
const mix = (a, b, t) => a + (b - a) * t;
const step = (a, b, x) => { const t = min(1, max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lin = (hex) => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const srgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

// ---- Shapes, on a 1024 canvas ----
/** The rounded square of macOS icons: 824 wide, continuous corners. */
function squircle(x, y, s, r) {
  const p = (k) => k * r;
  const c = [[1.528665, 0], [1.08849296, 0], [0.86840694, 0], [0.63149379, 0.07491139], [0.37282383, 0.16905956], [0.16905956, 0.37282383], [0.07491139, 0.63149379], [0, 0.86840694], [0, 1.08849296], [0, 1.52866498]];
  const pt = (cx, cy, sx, sy) => (q) => `${(cx + sx * p(q[0])).toFixed(2)} ${(cy + sy * p(q[1])).toFixed(2)}`;
  const tl = pt(x, y, 1, 1), tr = pt(x + s, y, -1, 1), br = pt(x + s, y + s, -1, -1), bl = pt(x, y + s, 1, -1), rv = c.slice().reverse();
  const f = (g) => `C${g(c[1])} ${g(c[2])} ${g(c[3])}C${g(c[4])} ${g(c[5])} ${g(c[6])}C${g(c[7])} ${g(c[8])} ${g(c[9])}`;
  const b = (g) => `C${g(rv[1])} ${g(rv[2])} ${g(rv[3])}C${g(rv[4])} ${g(rv[5])} ${g(rv[6])}C${g(rv[7])} ${g(rv[8])} ${g(rv[9])}`;
  return `M${bl(rv[0])}L${tl(rv[0])}${b(tl)}L${tr(c[0])}${f(tr)}L${br(rv[0])}${b(br)}L${bl(c[0])}${f(bl)}Z`;
}
const BODY = squircle(100, 100, 824, 185.4);
/** The message bubble with the curved tail, centred on the canvas and scaled. */
const BUBBLE = 'M512 282C676 282 800 382 800 512C800 642 676 742 512 742C470 742 430 735.5 394 723.5C358 756 300 776 246 776C240 776 238 769 243 765C272 743 287 716 288.5 683C246 638 224 578 224 512C224 382 348 282 512 282Z';
function polygon(d, scale = 1, dy = 0) {
  const n = d.match(/[A-Z]|-?[\d.]+/g), out = [];
  let i = 0, cmd = '', x = 0, y = 0;
  const num = () => +n[i++], put = (a, b) => out.push([512 + (a - 512) * scale, 512 + (b - 516) * scale + dy + 4 * (scale === 1 ? 1 : 0)]);
  while (i < n.length) {
    if (/[A-Z]/.test(n[i])) cmd = n[i++];
    if (cmd === 'Z') continue;
    if (cmd === 'C') { const [a, b, c, e, f, g] = [num(), num(), num(), num(), num(), num()]; for (let k = 1; k <= 40; k++) { const t = k / 40, u = 1 - t; put(u ** 3 * x + 3 * u * u * t * a + 3 * u * t * t * c + t ** 3 * f, u ** 3 * y + 3 * u * u * t * b + 3 * u * t * t * e + t ** 3 * g); } x = f; y = g; } else { x = num(); y = num(); put(x, y); }
  }
  return out;
}
/** Signed distance to a shape (negative inside) on a grid of n × n, and how high it bulges when filled with air. */
const G = 512;
function field(poly) {
  const inside = new Uint8Array(G * G), k = 1024 / G;
  for (let y = 0; y < G; y++) {
    const cy = (y + 0.5) * k, xs = [];
    for (let i = 0; i < poly.length; i++) { const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length]; if ((ay > cy) !== (by > cy)) xs.push(ax + ((cy - ay) / (by - ay)) * (bx - ax)); }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) for (let x = max(0, Math.ceil(xs[i] / k - 0.5)); x < min(G, xs[i + 1] / k - 0.5); x++) inside[y * G + x] = 1;
  }
  const dist = new Float32Array(G * G);
  // Exact distance to the outline, in a band around it; further away it only has to be large.
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    const px = (x + 0.5) * k, py = (y + 0.5) * k; let d = 1e9;
    for (let i = 0; i < poly.length; i++) { const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length], ex = bx - ax, ey = by - ay, l = ex * ex + ey * ey, t = l ? min(1, max(0, ((px - ax) * ex + (py - ay) * ey) / l)) : 0, qx = px - ax - t * ex, qy = py - ay - t * ey, q = qx * qx + qy * qy; if (q < d) d = q; }
    dist[y * G + x] = sqrt(d) * (inside[y * G + x] ? -1 : 1);
  }
  return { inside, dist };
}
function inflate(inside) {
  // Solves the shape of a soap film under pressure, coarse to fine, so there are no creases.
  let u = null;
  for (const n of [32, 64, 128, 256, 512]) {
    const s = G / n, m = new Uint8Array(n * n), v = new Float32Array(n * n), h2 = (1 / n) ** 2;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { m[y * n + x] = inside[floor((y + 0.5) * s) * G + floor((x + 0.5) * s)]; if (u) v[y * n + x] = u[(y >> 1) * (n / 2) + (x >> 1)] * m[y * n + x]; }
    for (let it = 0; it < (n < 128 ? 600 : n < 512 ? 260 : 120); it++) for (const odd of [0, 1]) for (let y = 1; y < n - 1; y++) for (let x = 1 + ((y + odd) & 1); x < n - 1; x += 2) { const i = y * n + x; if (m[i]) { const r = (v[i - 1] + v[i + 1] + v[i - n] + v[i + n] + h2) / 4; v[i] += (r - v[i]) * 1.6; } }
    u = v;
  }
  let top = 0; for (const x of u) top = max(top, x);
  return u.map((x) => sqrt(max(0, x) / top));
}
const read = (f, x, y) => { x = min(G - 1.001, max(0, x * (G / 1024) - 0.5)); y = min(G - 1.001, max(0, y * (G / 1024) - 0.5)); const i = floor(x), j = floor(y), a = x - i, b = y - j, o = j * G + i; return (f[o] * (1 - a) + f[o + 1] * a) * (1 - b) + (f[o + G] * (1 - a) + f[o + G + 1] * a) * b; };

// ---- Light ----
const ARCS = [{ color: lin('#ff6a1f'), hot: lin('#ffd9b8'), at: 150 }, { color: lin('#00c39c'), hot: lin('#c9fff0'), at: 30 }, { color: lin('#7a55ff'), hot: lin('#ddd2ff'), at: 270 }].map((a) => ({ ...a, at: (a.at * PI) / 180 }));
/** Distance to a piece of the ring with round ends, and the direction away from its centre line. */
function arc(x, y, a, R, half) {
  let t = atan2(-(y - 512), x - 512) - a.at; t = atan2(sin(t), cos(t));
  const c = min(half, max(-half, t)) + a.at, qx = 512 + R * cos(c), qy = 512 - R * sin(c), dx = x - qx, dy = y - qy, d = hypot(dx, dy) || 1e-6;
  return { d, nx: dx / d, ny: dy / d };
}
const body = field(polygon(BODY).map(([x, y]) => [x, y]));

function icon(size, { R = 286, tube = 25, half = 47, scale = 0.62, soft = 1 }) {
  const shape = field(polygon(BUBBLE, scale)), puff = inflate(shape.inside), H = (half * PI) / 180;
  const ss = size >= 512 ? 2 : size >= 128 ? 4 : 8, px = Buffer.alloc(size * size * 4);
  const ground = (x, y) => {
    const t = (y - 100) / 824, c = [mix(0.034, 0.0055, step(0, 0.95, t)), mix(0.036, 0.0058, step(0, 0.95, t)), mix(0.043, 0.0072, step(0, 0.95, t))];
    // A large soft lamp above, mirrored in the glass.
    const lamp = step(470, 60, hypot((x - 512) * 0.62, y + 60)) * 0.021; for (let i = 0; i < 3; i++) c[i] += lamp;
    for (const a of ARCS) { const { d } = arc(x, y, a, R, H), near = max(0, d - tube); for (let i = 0; i < 3; i++) c[i] += a.color[i] * soft * (0.27 * exp(-near / 17) + 0.07 * exp(-near / 80)); }
    return c;
  };
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let r = 0, g = 0, b = 0, al = 0;
    for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
      const x = ((i + (sx + 0.5) / ss) / size) * 1024, y = ((j + (sy + 0.5) / ss) / size) * 1024, db = read(body.dist, x, y);
      if (db > 0) { // the shadow the icon casts on whatever is behind it
        const s = 0.32 * exp(-max(0, read(body.dist, x, y - 12)) / 13) * step(60, 0, db); al += s; continue;
      }
      const c = ground(x, y);
      // Edge of the slab: it catches the lamp on top and a little light from below.
      const ex = read(body.dist, x + 2, y) - read(body.dist, x - 2, y), ey = read(body.dist, x, y + 2) - read(body.dist, x, y - 2), en = hypot(ex, ey) || 1, up = -ey / en;
      const edge = exp(db / 2.6) * (up > 0 ? 0.5 * up ** 1.5 + 0.045 : 0.045 + 0.05 * -up) + 0.05 * exp(db / 22) * max(0, up); for (let k = 0; k < 3; k++) c[k] += edge;
      // The bubble's shadow on the slab
      const sh = 0.72 * step(46, -30, read(shape.dist, x, y - 20)); for (let k = 0; k < 3; k++) c[k] *= 1 - sh;
      for (const a of ARCS) {
        const { d, nx, ny } = arc(x, y, a, R, H);
        if (d < tube + 7) { const dark = 0.75 * step(tube + 7, tube, d); for (let k = 0; k < 3; k++) c[k] *= 1 - dark; }
        if (d < tube) {
          const s = d / tube, nz = sqrt(1 - s * s), core = nz ** 5, cover = min(1, (tube - d) / 1.2), lampSpot = max(0, nx * -0.18 + -ny * 0.66 * s + nz * 0.66) ** 26, under = s * max(0, ny) * (1 - nz);
          for (let k = 0; k < 3; k++) { const e = a.color[k] * (0.42 + 0.95 * nz * nz) + a.hot[k] * 0.62 * core + lampSpot * 0.5 + under * 0.12; c[k] = mix(c[k], e, cover); }
        }
      }
      const sd = read(shape.dist, x, y);
      if (sd < 0) {
        const q = 2.5, k = 150 * scale, gx = ((read(puff, x + q, y) - read(puff, x - q, y)) / (2 * q)) * k, gy = ((read(puff, x, y + q) - read(puff, x, y - q)) / (2 * q)) * k, l = hypot(gx, gy, 1), nx = -gx / l, ny = -gy / l, nz = 1 / l;
        const f = (1 - nz) ** 3, inside = -sd, behind = ground(x - nx * 70, y - ny * 70), t = (y - (512 - 150)) / 300;
        const day = 0.83 + 0.24 * max(0, -ny) - 0.26 * max(0, ny) - 0.09 * step(0, 1, t), lampSpot = step(0.62, 0.95, -ny * 0.86 + nz * 0.5) * 0.35 * step(4, 16, inside);
        const cool = [0.955, 0.975, 1.03], out = [0, 0, 0];
        for (let m = 0; m < 3; m++) out[m] = max(0, day) * cool[m] * (1 - 0.5 * f) + behind[m] * 1.6 * f + lampSpot;
        for (const a of ARCS) { const w = max(0, nx * cos(a.at) - ny * sin(a.at)) ** 1.5 * (0.13 + 0.95 * exp(-inside / 15)) * hypot(nx, ny); for (let m = 0; m < 3; m++) out[m] = mix(out[m], a.color[m] * 1.15 + 0.05, min(0.92, w * 1.05)); }
        const rim = exp(-inside / 2.2) * (0.25 + 0.75 * max(0, -ny)) * 0.55, cover = min(1, inside / 1.3); for (let m = 0; m < 3; m++) c[m] = mix(c[m], out[m] + rim, cover);
      }
      const cover = min(1, -db / 1.1);
      r += c[0] * cover; g += c[1] * cover; b += c[2] * cover; al += cover;
    }
    const n = ss * ss, a = al / n, o = (j * size + i) * 4;
    // Bright light rolls off gently instead of being cut.
    const film = (v) => { v = a ? v / n / a : 0; return v < 0.75 ? v : 0.75 + 0.25 * (1 - exp(-(v - 0.75) / 0.25)); };
    px[o] = 255 * srgb(film(r)); px[o + 1] = 255 * srgb(film(g)); px[o + 2] = 255 * srgb(film(b)); px[o + 3] = 255 * min(1, a);
  }
  return png(size, size, px);
}
/** Black and transparent only: macOS colors it to suit the menu bar. */
function tray(w, h) {
  const shape = field(polygon(BUBBLE, 0.80, 0)), px = Buffer.alloc(w * h * 4), H = (44 * PI) / 180, ss = 8, k = 1040 / h;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    let al = 0;
    for (let s = 0; s < ss * ss; s++) { const x = 512 + (i + ((s % ss) + 0.5) / ss - w / 2) * k, y = 512 + (j + (floor(s / ss) + 0.5) / ss - h / 2) * k; if ((x > 2 && y > 2 && x < 1022 && y < 1022 && read(shape.dist, x, y) < 0) || ARCS.some((a) => arc(x, y, a, 442, H).d < 46)) al++; }
    px[(j * w + i) * 4 + 3] = (255 * al) / (ss * ss);
  }
  return png(w, h, px);
}
const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function png(w, h, px) {
  const part = (type, data) => { const len = Buffer.alloc(4), sum = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type), data]); len.writeUInt32BE(data.length); sum.writeUInt32BE(crc(body)); return Buffer.concat([len, body, sum]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  // Every row is stored as the difference to the one above, which packs smooth shading well.
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { const o = y * (w * 4 + 1); raw[o] = y ? 2 : 0; for (let x = 0; x < w * 4; x++) raw[o + 1 + x] = (px[y * w * 4 + x] - (y ? px[(y - 1) * w * 4 + x] : 0)) & 255; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('sRGB', Buffer.from([0])), part('IDAT', zlib.deflateSync(raw, { level: 9 })), part('IEND', Buffer.alloc(0))]);
}

// Small sizes get thicker lights and a larger bubble, so everything stays readable at 16 pixels.
const looks = (n) => (n <= 16 ? { R: 300, tube: 44, half: 44, scale: 0.66, soft: 0.7 } : n <= 32 ? { R: 298, tube: 38, half: 45, scale: 0.65, soft: 0.8 } : n <= 64 ? { R: 292, tube: 32, half: 46, scale: 0.63, soft: 0.9 } : {});
if (process.env.ICON_ONLY) { fs.mkdirSync(OUT, { recursive: true }); for (const n of process.env.ICON_ONLY.split(',').map(Number)) fs.writeFileSync(path.join(OUT, `icon-${n}.png`), icon(n, looks(n))); process.exit(); }
const all = Object.fromEntries([16, 32, 64, 128, 256, 512, 1024].map((n) => [n, icon(n, looks(n))]));
// An .icns file is a list of PNGs, each with a four-letter name for its size.
const parts = [['icp4', 16], ['icp5', 32], ['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic08', 256], ['ic13', 256], ['ic09', 512], ['ic14', 512], ['ic10', 1024]].map(([type, n]) => { const h = Buffer.alloc(8); h.write(type, 0, 'ascii'); h.writeUInt32BE(all[n].length + 8, 4); return Buffer.concat([h, all[n]]); });
const head = Buffer.alloc(8); head.write('icns', 0, 'ascii'); head.writeUInt32BE(8 + parts.reduce((s, p) => s + p.length, 0), 4);
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'icon.icns'), Buffer.concat([head, ...parts]));
fs.writeFileSync(path.join(OUT, 'icon.png'), all[1024]);
fs.writeFileSync(path.join(OUT, '..', 'web', 'icon.png'), all[256]);
fs.writeFileSync(path.join(OUT, 'trayTemplate.png'), tray(18, 18));
fs.writeFileSync(path.join(OUT, 'trayTemplate@2x.png'), tray(36, 36));
