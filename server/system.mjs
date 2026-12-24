// How the computer itself is doing: memory pressure, memory use and network speed.
// On a Mac the numbers come from the system's own tools: vm_stat, sysctl and netstat. None of them needs special rights.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NODE } from './cli.mjs';

const FAKES = process.env.ACC_SYSTEM_TOOLS; // stand-ins for the sample data and the tests
const KEEP = 150;
const PATHS = { vm_stat: '/usr/bin/vm_stat', sysctl: '/usr/sbin/sysctl', netstat: '/usr/sbin/netstat' };

const tool = (name, args = []) => new Promise((done) => {
  const [bin, all] = FAKES ? [NODE, [path.join(FAKES, `${name}.mjs`), ...args]] : [PATHS[name], args];
  // sysctl ends with an error when one name is unknown, but still prints the others.
  execFile(bin, all, { timeout: 4000, maxBuffer: 4 << 20, env: { ...process.env, LC_ALL: 'C', ...(FAKES && process.versions.electron && { ELECTRON_RUN_AS_NODE: '1' }) } }, (_e, out) => done(out || ''));
});

const UNIT = { K: 2 ** 10, M: 2 ** 20, G: 2 ** 30, T: 2 ** 40 };
const LEVEL = { 1: 'normal', 2: 'warning', 4: 'critical' };

/** The three outputs of a Mac, put together the way Activity Monitor groups them. */
export function macMemory(vm, sys) {
  const size = +vm.match(/page size of (\d+)/)?.[1] || 16384;
  const page = (label) => { const m = vm.match(new RegExp(`^"?${label}"?:\\s+(\\d+)`, 'mi')); return m ? +m[1] * size : null; };
  const value = (name) => sys.match(new RegExp(`^${name.replace(/\./g, '\\.')}\\s*[:=]\\s*(.+)$`, 'm'))?.[1].trim();
  const total = +value('hw.memsize') || os.totalmem();
  const anonymous = page('Anonymous pages'), wired = page('Pages wired down'), compressed = page('Pages occupied by compressor');
  if (anonymous == null || wired == null) return null;
  const purgeable = page('Pages purgeable') || 0;
  const app = Math.max(0, anonymous - purgeable), used = Math.min(total, app + wired + (compressed || 0));
  const free = value('kern.memorystatus_level'), swap = value('vm.swapusage')?.match(/used\s*=\s*([\d.]+)([KMGT])/);
  return { total, used, app, wired, compressed: compressed || 0, cached: (page('File-backed pages') || 0) + purgeable, swap: swap ? +swap[1] * UNIT[swap[2]] : null, pressure: free == null ? null : 100 - +free, level: LEVEL[value('kern.memorystatus_vm_pressure_level')] || null };
}
/** Bytes received and sent so far through the Mac's own network ports (Wi-Fi, Ethernet). VPN traffic passes through them too, so it is counted once. */
export function macTraffic(text) {
  let down = 0, up = 0, found = false;
  for (const l of text.split('\n')) {
    const f = l.trim().split(/\s+/);
    if (!/^en\d+\*?$/.test(f[0]) || !/^<Link#/.test(f[2] || '')) continue;
    // Counted from the right, because an interface without an address leaves that column out.
    const n = f.slice(3).filter((x) => /^(\d+|-)$/.test(x)).slice(0, 7);
    if (n.length < 6) continue;
    down += +n[2] || 0; up += +n[5] || 0; found = true;
  }
  return found ? { down, up } : null;
}

export function linuxMemory(text) {
  const v = (k) => { const m = text.match(new RegExp(`^${k}:\\s+(\\d+)`, 'm')); return m ? +m[1] * 1024 : 0; };
  const total = v('MemTotal'), left = v('MemAvailable'), share = (left / total) * 100;
  return { total, used: total - left, app: null, wired: null, compressed: null, cached: v('Cached') + v('Buffers'), swap: v('SwapTotal') - v('SwapFree'), pressure: Math.round(100 - share), level: share < 4 ? 'critical' : share < 10 ? 'warning' : 'normal' };
}
export function linuxTraffic(text) {
  let down = 0, up = 0;
  for (const l of text.split('\n')) { const m = l.match(/^\s*((?:en|eth|wl|ww|usb)\w*):\s*(.+)$/); if (m) { const f = m[2].trim().split(/\s+/); down += +f[0]; up += +f[8]; } }
  return { down, up };
}

async function read() {
  if (FAKES || process.platform === 'darwin') {
    const [vm, sys, net] = await Promise.all([tool('vm_stat'), tool('sysctl', ['hw.memsize', 'kern.memorystatus_vm_pressure_level', 'kern.memorystatus_level', 'vm.swapusage']), tool('netstat', ['-ibn'])]);
    return { memory: macMemory(vm, sys), traffic: macTraffic(net) };
  }
  if (process.platform === 'linux') return { memory: linuxMemory(fs.readFileSync('/proc/meminfo', 'utf8')), traffic: linuxTraffic(fs.readFileSync('/proc/net/dev', 'utf8')) };
  const total = os.totalmem(), used = total - os.freemem();
  return { memory: { total, used, app: null, wired: null, compressed: null, cached: null, swap: null, pressure: Math.round((used / total) * 100), level: null }, traffic: null };
}

const history = [];
let last = null, now = null, busy = null;
/** Takes one reading. The speed is what went through since the reading before. */
export function sample() {
  busy ??= (async () => {
    const at = Date.now(), { memory, traffic } = await read();
    const secs = last ? (at - last.at) / 1000 : 0;
    // After a pause, for example while the Mac slept, an average over the gap would say nothing about now.
    const speed = traffic && last?.traffic && secs > 0.4 && secs < 20 ? { down: Math.max(0, (traffic.down - last.traffic.down) / secs), up: Math.max(0, (traffic.up - last.traffic.up) / secs) } : null;
    last = { at, traffic };
    now = { at, memory, network: speed };
    if (memory || speed) { history.push({ at, used: memory ? memory.used / memory.total : null, pressure: memory?.pressure ?? null, level: memory?.level ?? null, down: speed?.down ?? null, up: speed?.up ?? null }); if (history.length > KEEP) history.shift(); }
    return now;
  })().finally(() => { busy = null; });
  return busy;
}
/** Readings from before the start, for the sample data. */
export const remember = (list) => { history.unshift(...list); };
export const systemNow = () => now;
export const systemName = FAKES || process.platform === 'darwin' ? 'This Mac' : 'This computer';
export const systemHistory = () => history;
