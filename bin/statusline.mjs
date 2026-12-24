#!/usr/bin/env node
// Claude Code runs this to draw its status line. It notes the plan limits for the dashboard,
// then shows your previous status line, or a short summary if you had none.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = process.env.ACC_HOME || path.join(os.homedir(), '.ai-command-center');
const input = fs.readFileSync(0, 'utf8');
let d = {};
try { d = JSON.parse(input); } catch { /* show nothing */ }
if (d.rate_limits && Object.keys(d.rate_limits).length) {
  try {
    const file = path.join(dir, 'claude-limits.json');
    fs.writeFileSync(`${file}.${process.pid}`, JSON.stringify({ at: Date.now(), rate_limits: d.rate_limits }), { mode: 0o600 });
    fs.renameSync(`${file}.${process.pid}`, file);
  } catch { /* the status line must never fail because of the dashboard */ }
}
let previous = null;
try { previous = JSON.parse(fs.readFileSync(path.join(dir, 'statusline-previous.json'), 'utf8')); } catch { /* none */ }
if (previous?.command) {
  const r = spawnSync(previous.command, { shell: true, input, encoding: 'utf8', timeout: 4000 });
  process.stdout.write(r.stdout || '');
} else {
  const left = (w) => (w?.used_percentage == null ? null : `${Math.round(100 - w.used_percentage)}% left`);
  const five = left(d.rate_limits?.five_hour), week = left(d.rate_limits?.seven_day);
  process.stdout.write([d.model?.display_name, five && `5-hour ${five}`, week && `week ${week}`].filter(Boolean).join('  ·  '));
}
