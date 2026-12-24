import { n } from './numbers.mjs';
const P = 16384, row = (label, bytes) => console.log(`${`${label}:`.padEnd(30)} ${String(Math.max(0, Math.round(bytes / P))).padStart(16)}.`);
const free = Math.max(0.05 * 2 ** 30, n.total - n.app - n.wired - n.compressed - n.files - n.purgeable);
console.log(`Mach Virtual Memory Statistics: (page size of ${P} bytes)`);
row('Pages free', free); row('Pages active', n.app * 0.6 + n.files * 0.5); row('Pages inactive', n.app * 0.4 + n.files * 0.4); row('Pages speculative', n.files * 0.1); row('Pages throttled', 0); row('Pages wired down', n.wired); row('Pages purgeable', n.purgeable);
row('"Translation faults"', 9e12); row('Pages copy-on-write', 2e11); row('Pages zero filled', 5e12); row('Pages reactivated', 9e10); row('Pages purged', 3e10);
row('File-backed pages', n.files); row('Anonymous pages', n.app + n.purgeable); row('Pages stored in compressor', n.compressed * 2.7); row('Pages occupied by compressor', n.compressed);
row('Decompressions', 4e11); row('Compressions', 6e11); row('Pageins', 3e11); row('Pageouts', 2e9); row('Swapins', 1e10); row('Swapouts', 2e10);
