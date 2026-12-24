// Notices changes on disk the moment they happen.
import fs from 'node:fs';

/** Calls `onChange(path inside the folder, or null)` for every change. Returns a function that stops it, or null if the folder isn't there yet. */
export function watchFolder(dir, onChange, { recursive = true, onEnd } = {}) {
  let w, open = true;
  try { if (!fs.statSync(dir).isDirectory()) return null; w = fs.watch(dir, { recursive, persistent: false }); } catch { return null; }
  const end = () => { if (!open) return; open = false; try { w.close(); } catch { /* already closed */ } onEnd?.(); };
  w.on('change', (_kind, name) => { if (!open) return; onChange(name == null ? null : String(name)); if (!fs.existsSync(dir)) end(); });
  w.on('error', end);
  return end;
}
