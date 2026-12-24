// Numbers for a sample MacBook with 16 GB, gently moving. The three scripts next to this one print them in the format of Apple's own tools.
import fs from 'node:fs';
const GB = 2 ** 30;
export function numbers(ms) {
  const t = ms / 1000 - 1.79e9;
  const wave = (period, shift = 0) => (1 + Math.sin((t / period) * 2 * Math.PI + shift)) / 2;
  // Bytes so far are the integral of the speed, so they only ever grow.
  const flow = (parts) => parts.reduce((s, [size, period, shift]) => s + size * (t / 2 - (period / (4 * Math.PI)) * Math.cos((t / period) * 2 * Math.PI + shift)), 0);
  return {
    total: 16 * GB, level: 1, app: (5.6 + 1.5 * wave(173) + 0.35 * wave(31, 1)) * GB, wired: 2.2 * GB, compressed: (1.4 + 0.4 * wave(113, 2)) * GB, files: (3.3 - 0.6 * wave(173)) * GB, purgeable: 0.2 * GB, swap: 1.1 * GB,
    down: Math.round(flow([[7e6, 67, 0], [4e6, 23, 1], [2.2e6, 11, 2], [0.9e6, 6.5, 0]])), up: Math.round(flow([[1.6e6, 41, 2], [0.9e6, 13, 0], [0.4e6, 7, 1]])),
  };
}
export const available = (n) => Math.round(100 * (1 - (n.app * 0.62 + n.wired + n.compressed * 1.4) / n.total));
let set = {};
try { set = JSON.parse(fs.readFileSync(process.env.ACC_FAKE_SYSTEM, 'utf8')); } catch { /* no fixed numbers */ }
export const n = { ...numbers(Date.now()), ...set };
n.available = set.available ?? available(n);
