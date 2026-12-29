// The app's place is an Applications folder: only there can it exchange itself for a new version.
// A copy that runs from the disk image or from Downloads offers to move there.
import fs from 'node:fs';
import path from 'node:path';

const older = (a, b) => a.localeCompare(b, 'en', { numeric: true }) < 0;

/** The app that's already in one of these folders. */
export function installed(folders, name = 'AI Command Center.app') {
  for (const f of folders) {
    const at = path.join(f, name);
    for (const d of ['engine', 'app']) try { const p = JSON.parse(fs.readFileSync(path.join(at, 'Contents', 'Resources', d, 'package.json'), 'utf8')); if (p.name === 'ai-command-center') return { path: at, version: p.version }; } catch { /* not there, or something else */ }
  }
  return null;
}

/** What a copy of version `here` does. there: the version in Applications. stay: the version that was told not to move.
 *  handed: the one in Applications was opened a moment ago, and this is what came back, so it isn't tried again.
 *  'open' starts the one in Applications instead, 'ask' offers to move, 'stay' goes on where it is. */
export function welcome({ here, there, stay, handed }) {
  if (there && !older(there, here)) return handed ? 'stay' : 'open';
  return stay === here ? 'stay' : 'ask';
}

/** Are both the very same app? one, other: what `codesign -dvvv` says about each. The CDHash is the fingerprint of all that was signed. */
export function sameApp(one, other) {
  const [a, b] = [one, other].map((said) => /^CDHash=([0-9a-f]{40})$/m.exec(said)?.[1]);
  return !!a && a === b;
}

/** The question, in the way macOS asks. */
export const question = ({ here, there }) => ({
  type: 'question', buttons: [there ? 'Replace' : 'Move to Applications', 'Not Now'], defaultId: 0, cancelId: 1,
  message: there ? `Replace version ${there} in Applications with ${here}?` : 'Move AI Command Center to Applications?',
  detail: `The app can only update itself from there.${there ? ' The older version is closed first and goes to the Trash.' : ''} Your chats and settings stay.`,
});
