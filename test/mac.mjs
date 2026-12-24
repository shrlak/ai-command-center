// Stand-ins for the Mac's own commands, so the installer can be rehearsed anywhere without touching an installed app.
import fs from 'node:fs';
import path from 'node:path';

export const ID = 'local.ai-command-center', APP = 'AI Command Center.app';
export const ELECTRON = /^ELECTRON="([\d.]+)"/m.exec(fs.readFileSync(path.join(import.meta.dirname, '..', 'install.sh'), 'utf8'))[1];
const FRAME = 'Contents/Frameworks/Electron Framework.framework/Versions/A/Resources';
/** A finished app as the installer leaves it. What a Mac keeps in its plist format is JSON here. frame: the version of Electron in it. */
export function makeApp(at, version, id = ID, { frame = ELECTRON, kind = 'arm64' } = {}) {
  for (const d of ['Contents/MacOS', 'Contents/Resources/app', FRAME]) fs.mkdirSync(path.join(at, d), { recursive: true });
  fs.writeFileSync(path.join(at, 'Contents', 'Info.plist'), JSON.stringify({ CFBundleIdentifier: id, CFBundleShortVersionString: version }));
  fs.writeFileSync(path.join(at, FRAME, 'Info.plist'), JSON.stringify({ CFBundleVersion: frame }));
  fs.writeFileSync(path.join(at, 'Contents', 'MacOS', 'AI Command Center'), kind);
  fs.writeFileSync(path.join(at, 'Contents', 'Resources', 'app', 'package.json'), JSON.stringify({ name: 'ai-command-center', version }));
  return at;
}
export const versionAt = (app) => { try { return JSON.parse(fs.readFileSync(path.join(app, 'Contents', 'Info.plist'), 'utf8')).CFBundleShortVersionString; } catch { return null; } };

/** Puts the stand-ins in `dir`. deny: a file that, while it exists, makes macOS refuse to touch installed apps: 'out' or 'in'. */
export function fakeMac(dir) {
  const bin = path.join(dir, 'mac-bin'), log = path.join(dir, 'mac.log'), deny = path.join(dir, 'deny'), broken = path.join(dir, 'broken-signature');
  fs.mkdirSync(bin, { recursive: true });
  const put = (name, text) => fs.writeFileSync(path.join(bin, name), text, { mode: 0o755 });
  const sh = (text) => `#!/bin/bash\n${text}\n`;
  put('uname', sh('[ "$1" = -m ] && echo arm64 || echo Darwin'));
  put('sw_vers', sh('echo 15.6'));
  put('shasum', sh('exit 0'));
  put('xattr', sh('exit 0'));
  put('file', sh('echo "Mach-O 64-bit executable $(cat "$2")"'));
  put('curl', sh(`echo "curl $*" >> "${log}"; while [ $# -gt 0 ]; do [ "$1" = -o ] && : > "$2"; shift; done`));
  put('open', sh(`echo "open $*" >> "${log}"`));
  put('codesign', sh(`echo "codesign $*" >> "${log}"; [ "$1" = --verify ] && [ -e "${broken}" ] && exit 1; exit 0`));
  put('ditto', sh(`E="$4/Electron.app/Contents"; mkdir -p "$E/MacOS" "$E/Resources" "$4/Electron.app/${FRAME}"; echo arm64 > "$E/MacOS/Electron"; echo "{}" > "$E/Info.plist"; echo '{"CFBundleVersion":"${ELECTRON}"}' > "$4/Electron.app/${FRAME}/Info.plist"; echo license > "$4/LICENSE"`));
  put('mv', sh(`D="$(cat "${deny}" 2>/dev/null)"
if [ "$D" = out ] && [[ "$1" == */Applications/AI* ]]; then exit 1; fi
if [ "$D" = in ] && [[ "$2" == */Applications/AI* ]] && [[ "$1" != *.old ]]; then mkdir -p "$2/Contents"; exit 1; fi
exec /bin/mv "$@"`));
  put('plutil', `#!${process.execPath}
const fs = require('fs'), [what, key, , value] = process.argv.slice(2), file = process.argv.at(-1), d = JSON.parse(fs.readFileSync(file, 'utf8'));
if (what === '-extract') { if (!(key in d)) process.exit(1); console.log(d[key]); process.exit(); }
if (what === '-replace') d[key] = value; else if (what === '-remove') { if (!(key in d)) process.exit(1); delete d[key]; } else process.exit();
fs.writeFileSync(file, JSON.stringify(d));
`);
  return { path: `${bin}${path.delimiter}${process.env.PATH}`, deny: (how) => (how ? fs.writeFileSync(deny, how) : fs.rmSync(deny, { force: true })), breakSignature: (on) => (on ? fs.writeFileSync(broken, '') : fs.rmSync(broken, { force: true })), log: () => { try { return fs.readFileSync(log, 'utf8'); } catch { return ''; } }, clear: () => fs.rmSync(log, { force: true }) };
}
