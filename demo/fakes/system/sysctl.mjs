import { n } from './numbers.mjs';
const mb = (b) => (b / 2 ** 20).toFixed(2), size = Math.max(2 ** 31, Math.ceil(n.swap / 2 ** 30) * 2 ** 30);
const all = { 'hw.memsize': n.total, 'kern.memorystatus_vm_pressure_level': n.level, 'kern.memorystatus_level': n.available, 'vm.swapusage': `total = ${mb(size)}M  used = ${mb(n.swap)}M  free = ${mb(size - n.swap)}M  (encrypted)` };
for (const k of process.argv.slice(2)) console.log(`${k}: ${all[k]}`);
